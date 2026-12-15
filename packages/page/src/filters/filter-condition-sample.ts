import type { FilterDeclaration } from './filter';
import type { Condition } from '../schema/condition';
import type { ConditionValue } from '../condition';

export type FilterConditionPart = Extract<Condition, { filter: string }>['part'];

export interface FilterConditionPartRule {
  readonly filterType: FilterDeclaration['type'];
  readonly part: FilterConditionPart;
  readonly requires?: 'hierarchy' | 'display:period';
  readonly valueKind: 'string[]' | 'string' | 'number' | 'boolean';
  readonly allowedOps: readonly string[];
}

/** Single-source truth matrix shared by condition validation and authoring governance checks. */
export const FILTER_CONDITION_PART_RULES: readonly FilterConditionPartRule[] = [
  {
    filterType: 'dimension',
    part: 'values',
    valueKind: 'string[]',
    allowedOps: ['containsAny', 'containsAll', 'isEmpty', 'isNotEmpty'],
  },
  {
    filterType: 'dimension',
    part: 'level',
    requires: 'hierarchy',
    valueKind: 'string',
    allowedOps: ['eq', 'ne', 'in', 'notIn', 'isNull', 'isNotNull', 'isEmpty', 'isNotEmpty'],
  },
  {
    filterType: 'boolean',
    part: 'value',
    valueKind: 'boolean',
    allowedOps: ['eq', 'ne', 'in', 'notIn', 'isNull', 'isNotNull'],
  },
  {
    filterType: 'timePoint',
    part: 'value',
    valueKind: 'string',
    allowedOps: ['eq', 'ne', 'in', 'notIn', 'isNull', 'isNotNull', 'isEmpty', 'isNotEmpty'],
  },
  {
    filterType: 'search',
    part: 'value',
    valueKind: 'string',
    allowedOps: ['eq', 'ne', 'in', 'notIn', 'isNull', 'isNotNull', 'isEmpty', 'isNotEmpty'],
  },
  {
    filterType: 'timeRange',
    part: 'from',
    valueKind: 'string',
    allowedOps: ['eq', 'ne', 'in', 'notIn', 'isNull', 'isNotNull', 'isEmpty', 'isNotEmpty'],
  },
  {
    filterType: 'timeRange',
    part: 'to',
    valueKind: 'string',
    allowedOps: ['eq', 'ne', 'in', 'notIn', 'isNull', 'isNotNull', 'isEmpty', 'isNotEmpty'],
  },
  {
    filterType: 'timeRange',
    part: 'mode',
    requires: 'display:period',
    valueKind: 'string',
    allowedOps: ['eq', 'ne', 'in', 'notIn', 'isNull', 'isNotNull', 'isEmpty', 'isNotEmpty'],
  },
  {
    filterType: 'numberRange',
    part: 'from',
    valueKind: 'number',
    allowedOps: ['eq', 'ne', 'in', 'notIn', 'gt', 'gte', 'lt', 'lte', 'isNull', 'isNotNull'],
  },
  {
    filterType: 'numberRange',
    part: 'to',
    valueKind: 'number',
    allowedOps: ['eq', 'ne', 'in', 'notIn', 'gt', 'gte', 'lt', 'lte', 'isNull', 'isNotNull'],
  },
] as const;

export function allowedFilterParts(f: FilterDeclaration): FilterConditionPart[] {
  return FILTER_CONDITION_PART_RULES.filter((rule): boolean => {
    if (rule.filterType !== f.type) {
      return false;
    }
    if (rule.requires === 'hierarchy') {
      return f.type === 'dimension' && Boolean(f.hierarchy);
    }
    if (rule.requires === 'display:period') {
      return f.type === 'timeRange' && f.display === 'period';
    }
    return true;
  }).map((rule): 'values' | 'level' | 'value' | 'from' | 'to' | 'mode' => rule.part);
}

/** The declared input type is shared by display and query-condition validation. */
export function declaredFilterSample(
  f: FilterDeclaration,
  part: FilterConditionPart,
): ConditionValue | undefined {
  if (part === 'mode') {
    return f.type === 'timeRange' && f.display === 'period' ? '' : undefined;
  }
  if (part === 'level') {
    return f.type === 'dimension' && f.hierarchy ? '' : undefined;
  }
  if (part === 'values') {
    return f.type === 'dimension' ? [''] : undefined;
  }
  if (part === 'from' || part === 'to') {
    return rangeFilterSample(f);
  }
  if (f.type === 'boolean') {
    return false;
  }
  return f.type === 'timePoint' || f.type === 'search' ? '' : undefined;
}
function rangeFilterSample(f: FilterDeclaration): ConditionValue | undefined {
  if (f.type === 'timeRange') {
    return '';
  }
  return f.type === 'numberRange' ? 0 : undefined;
}

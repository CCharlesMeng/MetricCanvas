import {
  appliedAmountRange,
  applyFilterTextValues,
  engineUiMessages,
  formatPeriod,
  formatPeriodFact,
  mapIocHeader,
  projectFieldSelections,
  type FilterTextValueReference,
  type FilterTextValueUsage,
  type IocHeaderDeclaration,
  type DisplayInputsSnapshot,
  type Page,
} from '@metriccanvas/page/internal';
import type { FilterValues, NumberRangeFilterValue } from '../../../runtime/src';
import { DEFAULT_NULL_TEXT, formatValue } from '../../../widgets/src/internal';

/** 同一文本投影供页面呈现与导出捕获使用，读取已应用状态而非输入草稿。 */
export function filterTextPage(
  page: Page,
  usages: readonly FilterTextValueUsage[],
  values: FilterValues,
  pending: ReadonlySet<string> = new Set(),
  locale?: string,
): Page {
  return projectFieldSelections(
    applyFilterTextValues(page, usages, (reference): string =>
      pending.has(reference.filter)
        ? DEFAULT_NULL_TEXT
        : filterText(reference, values, page.filters, locale),
    ),
    values,
    true,
  );
}

export function filterText(
  reference: FilterTextValueReference,
  values: FilterValues,
  declarations: Page['filters'] = [],
  locale?: string,
): string {
  const ui = engineUiMessages(locale);
  const value = values.get(reference.filter);
  if (!value) {
    return reference.format === 'period' ? ui.allPeriods : DEFAULT_NULL_TEXT;
  }
  switch (value.type) {
    case 'timePoint':
      return formatValue(value.value, reference.format, DEFAULT_NULL_TEXT, { locale });
    case 'timeRange':
      return formatPeriod({ start: value.from, end: value.to }, locale);
    case 'dimension':
      return value.values.length > 0 ? value.values.join(ui.listSeparator) : DEFAULT_NULL_TEXT;
    case 'boolean':
      return formatValue(value.value, reference.format, DEFAULT_NULL_TEXT, { locale });
    case 'search':
      return value.query
        ? formatValue(value.query, reference.format, DEFAULT_NULL_TEXT, { locale })
        : DEFAULT_NULL_TEXT;
    case 'numberRange': {
      const declaration = declarations?.find((f): boolean => f.id === reference.filter);
      if (declaration?.type === 'numberRange' && declaration.units) {
        return appliedAmountRange(declaration, value, values, locale);
      }
      return numericRangeText(value, reference.format, ui.rangeTo, locale);
    }
    default: {
      const exhaustive: never = value;
      throw new Error(`Unhandled filter value kind: ${String(exhaustive)}`);
    }
  }
}

function numericRangeText(
  value: NumberRangeFilterValue,
  format: FilterTextValueReference['format'],
  separator: string,
  locale?: string,
): string {
  const bound = (endpoint?: number): string | undefined =>
    endpoint === undefined
      ? undefined
      : formatValue(endpoint, format, DEFAULT_NULL_TEXT, { locale });
  const from = bound(value.from);
  const to = bound(value.to);
  if (from === undefined) {
    return to === undefined ? DEFAULT_NULL_TEXT : `≤ ${to}`;
  }
  if (to === undefined) {
    return `≥ ${from}`;
  }
  return from === to ? from : `${from}${separator}${to}`;
}

export function periodFactPage(
  page: Page,
  snapshot?: DisplayInputsSnapshot,
  revision = 0,
  locale?: string,
): Page {
  return mapIocHeader(page, (header): IocHeaderDeclaration => {
    if (!header.identity?.facts) {
      return header;
    }
    const facts = header.identity.facts.map((fact): typeof fact =>
      typeof fact.value === 'object' && 'fact' in fact.value
        ? {
            ...fact,
            value:
              formatPeriodFact(snapshot, fact.value.fact, fact.value.part, revision, locale) ??
              DEFAULT_NULL_TEXT,
          }
        : fact,
    );
    return { ...header, identity: { ...header.identity, facts } };
  });
}

import {
  engineUiMessages,
  type FilterDeclaration,
  flattenPageComponents,
  formatPeriod,
  isEnglishLocale,
  type ReportHeaderProps,
  usesLegacyReportHeaderPeriod,
} from '@metriccanvas/page/internal';
import type { FilterValues } from '../../runtime/src';

export function headerDateDeclarations(
  props: ReportHeaderProps,
  declarations: readonly FilterDeclaration[],
): FilterDeclaration[] {
  return (props.filterIds ?? []).flatMap((id): FilterDeclaration | never[] => declarations.find((f): boolean => f.id === id) ?? []);
}

/** 6.13/6.14 的只读兼容；6.15 文本只由显式引用决定。 */
export function headerPeriod(
  props: ReportHeaderProps,
  declarations: readonly FilterDeclaration[],
  values: FilterValues,
  legacyReportHeaderPeriod: boolean | string,
  locale?: string,
): string | undefined {
  const enabled =
    typeof legacyReportHeaderPeriod === 'boolean'
      ? legacyReportHeaderPeriod
      : usesLegacyReportHeaderPeriod(legacyReportHeaderPeriod);
  if (!enabled) {
    return undefined;
  }
  if (!props.filterIds?.length) {
    return undefined;
  }
  const ui = engineUiMessages(locale);
  const sep = isEnglishLocale(locale) ? '; ' : '；';
  const dates = headerDateDeclarations(props, declarations);
  return dates
    .map((filter): string => {
      const value = values.get(filter.id);
      let period = ui.allPeriods;
      if (value?.type === 'timePoint') {
        period = value.value;
      } else if (value?.type === 'timeRange') {
        period = formatPeriod({ start: value.from, end: value.to }, locale);
      }
      return dates.length === 1 ? period : `${filter.label ?? ui.periodLabel}${ui.colon}${period}`;
    })
    .join(sep);
}

export function contentFilterDeclarations(
  page: { sections: Array<{ components: import('@metriccanvas/page/internal').Component[] }> },
  declarations: FilterDeclaration[],
): FilterDeclaration[] {
  const headerIds = new Set(
    page.sections.flatMap((s): string[] =>
      s.components.flatMap((c): string[] => (c.type === 'reportHeader' ? (c.props.filterIds ?? []) : [])),
    ),
  );
  const chartIds = new Set(
    flattenPageComponents(page).flatMap((component): string[] =>
      component.type === 'filterGroup' ? [component.props.filterId] : [],
    ),
  );
  return declarations.filter((f): boolean => !headerIds.has(f.id) && !chartIds.has(f.id));
}

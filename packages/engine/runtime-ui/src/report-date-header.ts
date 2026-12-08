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
  return (props.filterIds ?? []).flatMap((id) => declarations.find((f) => f.id === id) ?? []);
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
  if (!enabled) return undefined;
  if (!props.filterIds?.length) return undefined;
  const ui = engineUiMessages(locale);
  const sep = isEnglishLocale(locale) ? '; ' : '；';
  const dates = headerDateDeclarations(props, declarations);
  return dates
    .map((filter) => {
      const value = values.get(filter.id);
      const period =
        value?.type === 'timePoint'
          ? value.value
          : value?.type === 'timeRange'
            ? formatPeriod({ start: value.from, end: value.to }, locale)
            : ui.allPeriods;
      return dates.length === 1 ? period : `${filter.label ?? ui.periodLabel}${ui.colon}${period}`;
    })
    .join(sep);
}

export function contentFilterDeclarations(
  page: { sections: Array<{ components: import('@metriccanvas/page/internal').Component[] }> },
  declarations: FilterDeclaration[],
): FilterDeclaration[] {
  const headerIds = new Set(
    page.sections.flatMap((s) =>
      s.components.flatMap((c) => (c.type === 'reportHeader' ? (c.props.filterIds ?? []) : [])),
    ),
  );
  const chartIds = new Set(
    flattenPageComponents(page).flatMap((component) =>
      component.type === 'filterGroup' ? [component.props.filterId] : [],
    ),
  );
  return declarations.filter((f) => !headerIds.has(f.id) && !chartIds.has(f.id));
}

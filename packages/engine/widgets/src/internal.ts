/**
 * Package-internal pure-TS widgets entry for `runtime-ui` within `@metriccanvas/engine`.
 * Symbols here are NOT part of the public `@metriccanvas/engine/widgets` API contract.
 * Intentionally excludes `.svelte` components (see `./internal-skeleton.ts` and `./internal-summary.ts`) and heavy chart
 * modules (BarChart/LineChart/PieChart/MapChart/Gauge/EChart) to preserve Node testability and
 * Embed code-splitting boundaries.
 */
export {
  type GeographyInput,
  organizationEntries,
  type RegionMapDisplayNames,
} from './components/map-chart/geography';
export type { MapViewport } from './components/map-chart/options';
export {
  compatibleTableFormat,
  formatTableCell,
  tableDataWarnings,
  tableEnumLabel,
} from './components/table/model/cell-presentation';
export { buildTableColumnLayout, type TableColumnLayout } from './components/table/header/columns';
export {
  type AlignedTableRow,
  alignedCellArrow,
  alignedCellText,
  alignedFallback,
  alignedFieldValue,
  projectTableRows,
  tableRowColumn,
} from './components/table/model/rows';
export {
  gateTableCellProgress,
  gateTableProgressAction,
  type TableActionGate,
  type TableProgressContext,
} from './components/table/model/progress-interaction';
export {
  shouldApplyTableHeaderFilter,
  type TableHeaderFilterValue,
  type TablePaginationState,
  type TableSelectedCell,
  type TableSortRule,
  type TableViewState,
} from './components/table/model/view-state';
export type { TextBlockLink } from './components/text/links';
export { absoluteDisplayText, ratioLimitText } from './shared/formatting/absolute-display-limit';
export { CHART_OPTION_PATHS } from './shared/charts/chart-option-extension';
export {
  fieldRow,
  type NamedDataSlots,
  resolveField,
  semanticHtmlFieldPresentation,
} from './shared/component-data';
export { appendDisplayUnit } from './shared/formatting/display-unit';
export {
  EXPORT_SCALE_CONTEXT,
  STATIC_EXPORT_CONTEXT,
  TABLE_EXPORT_ALLOWED,
  TABLE_EXPAND_CONTEXT,
  type TableExpandControl,
} from './shared/contexts/widget-contexts';
export { resolvedUnit } from './shared/formatting/field-presentation';
export {
  currentWidgetLocale,
  RUNTIME_LOCALE_CONTEXT,
  type RuntimeLocaleReader,
  useRuntimeLocale,
  useUiMessages,
} from './shared/contexts/locale-context';
export { percentDigits } from './shared/formatting/numeric-presentation';
export { type NumericScale, numericScale } from './shared/formatting/numeric-scale';
export {
  parseSemanticHtml,
  type SemanticHtmlNode,
  semanticDataPresentation,
  semanticHtmlInstructions,
} from './shared/semantic-html/semantic-html';
export { tableValueColor } from './shared/formatting/value-color';
export {
  cloneDisplayDictionaries,
  type DisplayDictionaries,
  type DisplayDictionary,
  freezeDisplayDictionaries,
  lookupDisplayDictionary,
} from './shared/formatting/display-dictionary';
export { DEFAULT_NULL_TEXT, formatValue, hasDisplayValue } from './shared/formatting/value-format';

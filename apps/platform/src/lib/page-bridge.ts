/**
 * Platform internal bridge for `@metriccanvas/page/internal`.
 *
 * All platform authoring/editing/reading modules import low-level page protocol
 * helpers through this single module so the surface stays explicit and auditable.
 * When external hosts need an authoring SDK, this contract can be promoted to
 * `@metriccanvas/page/authoring` cleanly.
 */
export {
  applyPresentationOperation,
  componentCatalogEntry,
  documentIocHeader,
  flattenPageComponents,
  isChartOptionError,
  isFilterTextValueReference,
  isObjectDqeItem,
  isTextValueComposition,
  isTextValueReference,
  pageListEntry,
  pageParamDeclarations,
  parseRuntimePage,
  presentationTarget,
  presentationTargets,
  QUERY_PERIODS,
  querySelection,
  resolvePeriodQuery,
  resolvePeriodSelection,
  valueFormatPresets,
  walkDocumentComponents,
  type Component,
  type ComponentCatalogEntry,
  type Condition,
  type DataRow,
  type DataSource,
  type DqeFilterBinding,
  type DqeQueryDefinition,
  type FilterDeclaration,
  type IocHeaderDeclaration,
  type JsonObject,
  type JsonValue,
  type PeriodMode,
  type PeriodQueryPolicy,
  type PresentationTarget,
  type QueryFieldDefinition,
  type QueryPeriod,
  type TextValue,
  type TimeWindow,
} from '@metriccanvas/page/internal';

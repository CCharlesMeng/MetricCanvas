/**
 * Platform internal bridge for `@metriccanvas/page/internal`.
 *
 * All platform authoring/editing/reading modules import low-level page protocol
 * helpers through this single module so the surface stays explicit and auditable.
 * When external hosts need an authoring SDK, this contract can be promoted to
 * `@metriccanvas/page/authoring` cleanly.
 */
import { applyPresentationOperation as internalApplyPresentationOperation } from '@metriccanvas/page/internal';

export const convertDataComponentProps =
  internalApplyPresentationOperation.convertDataComponentProps;
export const isConvertibleDataComponentType =
  internalApplyPresentationOperation.isConvertibleDataComponentType;
export type ComponentConversionField = Parameters<
  typeof convertDataComponentProps
>[0]['fields'][string];
export type ComponentConversionInput = Parameters<typeof convertDataComponentProps>[0];
export type ComponentConversionResult = ReturnType<typeof convertDataComponentProps>;
export type ConvertibleDataComponentType = ComponentConversionInput['toType'];

export {
  applyPresentationOperation,
  buildComponentFieldManifest,
  componentCatalogEntry,
  componentFieldManifest,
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
  type ComponentFieldManifest,
  type ComponentFieldManifestEntry,
  type ComponentType,
  type Condition,
  type DataRow,
  type DataSource,
  type DqeFilterBinding,
  type DqeQueryDefinition,
  type FieldDomainGroup,
  type FieldRoleConstraint,
  type FieldSemanticKind,
  type FieldSemanticMeta,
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

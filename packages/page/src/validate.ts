import type { ErrorObject } from 'ajv';
import { aiSummaryPositionErrors } from './components/ai-summary-region';
import { amountErrors, moneyComputeErrors } from './validate/amount-validation';
import { attachInitialFallbacks } from './components/cell-fallback';
import { chartOptionErrors, withoutChartOptions } from './components/chart-option';
import { chartConstantInputErrors } from './validate/chart-value-validation';
import { dataSourceStructureErrors } from './validate/data-source-structure-errors';
import type { TypedError } from './errors';
import { fieldSelectionErrors } from './fields/field-selection';
import { filterGroupErrors, obsoleteChartFilterErrors } from './filters/filter-group';
import { filterTextValueErrors } from './filters/filter-text-value';
import { pageI18nErrors } from './i18n/validate';
import { emptyIocHeaderErrors } from './ioc/ioc-header';
import {
  canonicalIocHeaderControls,
  expandIocHeaderRegion,
  iocHeaderControlErrors,
  sourceIocRegionDocument,
} from './ioc/ioc-header-normalization';
import {
  canonicalLayoutDocument,
  layoutCompatibilityErrors,
} from './normalize/layout-compatibility';
import { adaptLegacyPageDocument } from './normalize/legacy-compatibility';
import { materializePageDocument } from './normalize/materialize';
import { metricBeforeErrors } from './components/metric-before';
import { metricCardTipTitleErrors, metricDefinitionErrors } from './components/metric-card';
import { nativeIocRuntimePage } from './ioc/native-ioc';
import { navigationErrors, urlInputErrors } from './components/navigate';
import type { Page } from './page';
import type { PageDocument } from './page-document';
import { type PageParamDeclaration, pageParamErrors } from './params/page-param';
import { paramBindingErrors } from './params/param-bindings';
import { periodAggregationErrors } from './validate/period-aggregation-validation';
import { presentationPolicyErrors } from './edit/presentation-policy';
import { queryBindingWhenErrors } from './query/query-binding-when';
import { queryParamReferenceErrors } from './params/query-param-references';
import { querySelectionErrors } from './validate/query-selection-validation';
import { normalizeReportExportScales } from './components/report-export';
import { validationVariants } from './query/selection-variants';
import { sourceCandidateErrors } from './query/source-candidates';
import { pageStructureValidator } from './validate/structure-validator';
import { columnScopeErrors } from './table/condition-scope';
import { tableEnumErrors } from './table/enum-values';
import { tableHeaderDefaultErrors } from './table/header-defaults';
import { tableHeaderInputErrors } from './table/header-params';
import type { TemporalEvaluation } from './period/temporal-evaluation';
import type { TextValueResolution } from './params/text-value';
import { timeExtensionErrors } from './validate/time-extension-validation';
import {
  compositeCardStructureErrors,
  filterDeclarations,
  optionalParamHint,
  pageParamDeclarations,
  schemaError,
  tabContainerStructureErrors,
  toTypedError,
  withoutGuidedPaths,
} from './validate/helpers';
import { invariantErrors } from './validate/invariants';
import { unionStructureErrors } from './validate/union-structure-errors';
import {
  capabilityFloorErrors,
  isForwardCompatibleMinorVersion,
  isRuntimePrecheckVersion,
  PAGE_SCHEMA_MAJOR,
  versionErrors,
  versionPolicy,
} from './version';

export type PageParseResult =
  | { ok: true; page: Page; errors: [] }
  | { ok: false; errors: TypedError[] };

export interface PageParseOptions {
  evaluation?: TemporalEvaluation;
  /**
   * 本次打开的页面参数取值与展示格式化。缺省时按校验期代入处理:
   * 必需参数代入默认值或占位符,可选参数按缺席处理(见 `validationResolution`)。
   */
  textValues?: TextValueResolution;
}

/** 不可信文档通过结构、字段分组、引用、字段契约和能力校验后才可视为 Page。 */
export function parsePage(input: unknown, options: PageParseOptions = {}): PageParseResult {
  return parsePageDocument(input, options);
}

type CapabilityDiagnosticReporter = (diagnostics: TypedError[]) => void;
const ignoreCapabilityDiagnostics: CapabilityDiagnosticReporter = (): void => {};

/** Read an executable page with the current engine, preserving historical version semantics. */
export function parseRuntimePage(
  input: unknown,
  options: PageParseOptions = {},
  reportCapabilityDiagnostics = ignoreCapabilityDiagnostics,
): PageParseResult {
  return parsePageDocument(input, options, reportCapabilityDiagnostics);
}

function structuralErrors(document: unknown, errors?: ErrorObject[] | null): TypedError[] {
  return unionStructureErrors(document, dataSourceStructureErrors(document, errors ?? [])).map(
    toTypedError,
  );
}

function preparePrecheckDocument(
  document: unknown,
  runtimeRead: boolean,
): {
  validationDocument: unknown;
  versionDiagnostics: TypedError[];
  preservedSchemaVersion?: string;
} {
  const forwardMinor = !runtimeRead && isForwardCompatibleMinorVersion(document);
  const runtimePrecheck = runtimeRead && isRuntimePrecheckVersion(document);
  if (!forwardMinor && !runtimePrecheck) {
    return { validationDocument: document, versionDiagnostics: [] };
  }
  const record = document as Record<string, unknown>;
  return {
    validationDocument: {
      ...record,
      schemaVersion: versionPolicy.current,
    },
    versionDiagnostics: versionErrors(document),
    ...(forwardMinor && typeof record.schemaVersion === 'string'
      ? { preservedSchemaVersion: record.schemaVersion }
      : {}),
  };
}

function withVersionDiagnostics(
  result: PageParseResult,
  versionDiagnostics: TypedError[],
): PageParseResult {
  if (result.ok || versionDiagnostics.length === 0) {
    return result;
  }
  return { ok: false, errors: [...versionDiagnostics, ...result.errors] };
}

function parsePageDocument(
  input: unknown,
  options: PageParseOptions,
  reportCapabilityDiagnostics?: CapabilityDiagnosticReporter,
): PageParseResult {
  const document = sourceIocRegionDocument(input);
  const removed = [
    ...obsoleteChartFilterErrors(document),
    ...chartConstantInputErrors(document),
    ...iocHeaderControlErrors(document),
  ];
  if (removed.length > 0) {
    return { ok: false, errors: removed };
  }
  const optionErrors = chartOptionErrors(document);
  if (optionErrors.length > 0) {
    const other = parsePageDocument(
      withoutChartOptions(document),
      options,
      reportCapabilityDiagnostics && ignoreCapabilityDiagnostics,
    );
    return { ok: false, errors: [...optionErrors, ...(other.ok ? [] : other.errors)] };
  }
  const compatibleDocument = expandIocHeaderRegion(
    normalizeReportExportScales(adaptLegacyPageDocument(document)),
  );
  const { validationDocument, versionDiagnostics, preservedSchemaVersion } =
    preparePrecheckDocument(compatibleDocument, reportCapabilityDiagnostics !== undefined);
  const validateStructure = pageStructureValidator(validationDocument);
  if (!validateStructure(validationDocument)) {
    const structural = structuralErrors(validationDocument, validateStructure.errors);
    const guided = [
      ...versionErrors(compatibleDocument),
      ...compositeCardStructureErrors(validationDocument),
      ...tabContainerStructureErrors(validationDocument),
    ];
    if (guided.length > 0) {
      return { ok: false, errors: [...guided, ...withoutGuidedPaths(structural, guided)] };
    }
    return { ok: false, errors: structural };
  }

  const timeContractErrors = timeExtensionErrors(validationDocument as Page);
  if (timeContractErrors.length > 0) {
    return withVersionDiagnostics({ ok: false, errors: timeContractErrors }, versionDiagnostics);
  }
  const materializedResult = materializeValidatedPage(
    validationDocument as PageDocument,
    validateStructure,
    options,
    reportCapabilityDiagnostics,
    versionDiagnostics,
  );
  if (materializedResult.ok && preservedSchemaVersion !== undefined) {
    materializedResult.page.schemaVersion = preservedSchemaVersion;
  }
  return withVersionDiagnostics(materializedResult, versionDiagnostics);
}

function materializeValidatedPage(
  document: PageDocument,
  validateStructure: ReturnType<typeof pageStructureValidator>,
  options: PageParseOptions,
  reportCapabilityDiagnostics?: CapabilityDiagnosticReporter,
  versionDiagnostics: TypedError[] = [],
): PageParseResult {
  // 能力下限与页面参数判定都必须跑在文本取值替换之前:替换会把引用消解掉,
  // 拿解析产物去判会漏掉「声明 5.0 却引用了页面参数」这类文档。
  const declarations = pageParamDeclarations(document);
  const capabilityIssues = capabilityFloorErrors(document).map(
    (error): TypedError =>
      error.path.endsWith('/props/echartsOption')
        ? { ...error, type: 'CHART_OPTION_ERROR' as const }
        : error,
  );
  const runtimeRead =
    reportCapabilityDiagnostics !== undefined &&
    document.schemaVersion.startsWith(`${PAGE_SCHEMA_MAJOR}.`);
  const documentErrors = pageDeclarationErrors(
    document,
    declarations,
    runtimeRead ? [] : capabilityIssues,
  );
  if (documentErrors.length > 0) {
    return { ok: false, errors: documentErrors };
  }

  const materialized = materializePageDocument(document, options.textValues);
  if (materialized.errors.length > 0) {
    return { ok: false, errors: materialized.errors };
  }
  if (!validateStructure(materialized.document)) {
    const structural = structuralErrors(materialized.document, validateStructure.errors);
    return {
      ok: false,
      errors: declarations.some((declaration): boolean => declaration.required === false)
        ? [...structural, optionalParamHint()]
        : structural,
    };
  }

  const page = nativeIocRuntimePage(canonicalLayoutDocument(materialized.document as Page), false);
  if (page.params) {
    page.params = JSON.parse(JSON.stringify(declarations)) as PageParamDeclaration[];
  }
  const result = validateMaterializedPage(page, materialized, options);
  const diagnostics = [...versionDiagnostics, ...capabilityIssues];
  if (result.ok && runtimeRead && diagnostics.length > 0) {
    reportCapabilityDiagnostics(diagnostics);
  }
  return result;
}

function pageDeclarationErrors(
  document: PageDocument,
  declarations: PageParamDeclaration[],
  capabilityIssues: TypedError[],
): TypedError[] {
  const filters = filterDeclarations(document);
  return [
    ...metricBeforeErrors(document),
    ...metricCardTipTitleErrors(document as Page),
    ...(document.strictURLInputs &&
    declarations.some((p): boolean => !p.path && (p.value !== undefined || p.type === 'timeRange'))
      ? [schemaError('/strictURLInputs', '严格URL输入不支持旧数组固定参数，请使用分组参数')]
      : []),
    ...emptyIocHeaderErrors(document),
    ...(typeof document.params === 'object' &&
    !Array.isArray(document.params) &&
    declarations.length === 0
      ? [schemaError('/params', '分组参数至少声明一个参数')]
      : []),
    ...capabilityIssues,
    ...aiSummaryPositionErrors(document as Page),
    ...layoutCompatibilityErrors(document),
    ...paramBindingErrors(document),
    ...queryParamReferenceErrors(document),
    ...filterTextValueErrors(document, filters),
    ...pageI18nErrors(document),
    ...pageParamErrors(declarations, new Set(filters.map((filter): string => filter.id)), document),
  ];
}

/** 校验器只解析自有声明。浅复制索引，保留行、查询和对外返回的普通对象。 */
function validationPage(page: Page): Page {
  const dataSources: Page['dataSources'] = Object.create(null);
  for (const [id, source] of Object.entries(page.dataSources)) {
    const fields: Record<string, unknown> = Object.create(null);
    const entry = { ...source };
    entry.fields = Object.assign(fields, source.fields);
    dataSources[id] = entry;
  }
  return { ...page, dataSources };
}

function validateMaterializedPage(
  materializedPage: Page,
  materialized: ReturnType<typeof materializePageDocument>,
  options: PageParseOptions,
): PageParseResult {
  const page = validationPage(materializedPage);
  const conflicts: TypedError[] = [];
  const selectionErrors = [
    ...timeExtensionErrors(page),
    ...querySelectionErrors(page, conflicts),
    ...fieldSelectionErrors(page),
    ...periodAggregationErrors(page),
    ...queryBindingWhenErrors(page),
  ];
  if (selectionErrors.length > 0) {
    return { ok: false, errors: [...conflicts, ...selectionErrors] };
  }
  const errors: TypedError[] = [
    ...conflicts,
    ...metricDefinitionErrors(page),
    ...presentationPolicyErrors(page),
    ...columnScopeErrors(page),
    ...tableEnumErrors(page),
    ...tableHeaderDefaultErrors(page),
    ...tableHeaderInputErrors(page, options.textValues?.values),
    ...filterGroupErrors(page),
    ...sourceCandidateErrors(page),
  ];
  try {
    for (const { page: selection, mappingCases } of validationVariants(page)) {
      // 查询选择可能重新创建字段映射，按相同规则校验每个投影。
      const variant = selection === page ? page : validationPage(selection);
      errors.push(
        ...amountErrors(variant),
        ...moneyComputeErrors(variant),
        ...invariantErrors(variant, options.evaluation, mappingCases),
        ...navigationErrors(variant),
        ...urlInputErrors(variant),
      );
    }
  } catch (cause) {
    return { ok: false, errors: [schemaError('/sections', String(cause))] };
  }
  attachInitialFallbacks(
    materializedPage,
    materialized.initialFallbacks,
    materialized.initialWarnings,
  );
  return errors.length === 0
    ? { ok: true, page: canonicalIocHeaderControls(materializedPage), errors: [] }
    : { ok: false, errors };
}

/**
 * 完整文档的兼容读取/唯一写出边界。先校验再复制，仅升级布局表示；
 * 不写入参数物化值、字段展开或归一化后的 initial 行。原始修订/hash 由调用方先核验。
 */
export function normalizePageDocument(
  input: unknown,
  options: PageParseOptions = {},
): { ok: true; document: PageDocument; errors: [] } | { ok: false; errors: TypedError[] } {
  const document = sourceIocRegionDocument(input);
  const removed = [
    ...obsoleteChartFilterErrors(document),
    ...chartConstantInputErrors(document),
    ...iocHeaderControlErrors(document),
  ];
  if (removed.length > 0) {
    return { ok: false, errors: removed };
  }
  const optionErrors = chartOptionErrors(document);
  if (optionErrors.length > 0) {
    return { ok: false, errors: parsePage(document, options).errors };
  }
  const compatibleDocument = normalizeReportExportScales(adaptLegacyPageDocument(document));
  const parsed = parsePage(compatibleDocument, options);
  if (!parsed.ok) {
    return parsed;
  }
  // JSON 文档也可能是 Svelte Proxy，使用 JSON 树复制，不使用 structuredClone。
  const cloned = JSON.parse(JSON.stringify(compatibleDocument)) as PageDocument;
  const normalized = canonicalLayoutDocument(cloned);
  const positionErrors = aiSummaryPositionErrors(normalized as Page);
  if (positionErrors.length > 0) {
    return { ok: false, errors: positionErrors };
  }
  return { ok: true, document: normalized, errors: [] };
}

export function validate(document: unknown): TypedError[] {
  return parsePage(document).errors;
}

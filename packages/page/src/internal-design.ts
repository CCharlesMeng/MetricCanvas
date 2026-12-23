/**
 * 创作期内部契约面：承载页面编辑操作、参数提取程序、Schema 派生与表格语义诊断，供平台工作台与创作链路消费。
 */

export * from './edit/presentation-edit';
export * from './edit/presentation-operation';
export * from './edit/presentation-policy';
export {
  evaluateIocHeaderFilterOrder,
  extractPrimaryHeaderItems,
  headerHardOrderRank,
  headerSoftSubRank,
  type HeaderOrderContext,
  type HeaderOrderEvaluation,
  type HeaderOrderItem,
} from './ioc/ioc-header-order';
export {
  lintPageTables,
  type TableLintFinding,
  type TableLintReport,
  type TableLintSeverity,
} from './lint/table-linter';
export { assertNoQueryParamReferences } from './params/inline-query-params';
export { type ParameterProgramRequest, runPageParameterProgram } from './params/parameter-program';
export { hasQueryParamReferences } from './params/query-param-references';
export { pageAuthoringSchema, pageSchema } from './schema';
export { compositeCardChildTypes } from './schema/component';
export {
  buildComponentFieldManifest,
  type ComponentFieldManifest,
  type ComponentFieldManifestEntry,
  type ComponentType,
  componentFieldManifest,
  type FieldDomainGroup,
  type FieldRoleConstraint,
  type FieldSemanticKind,
  type FieldSemanticMeta,
  fieldSemanticRegistry,
} from './schema/field-semantics';
export { type AuthoringProfile, deriveProfileAuthoringSchema } from './schema-profile';
export { fileNameErrors } from './validate/file-name';
export {
  BUILTIN_IOC_NAMED_SET_IDS,
  type BuiltinIocNamedSetId,
  isBuiltinIocNamedSetId,
  suggestBuiltinNamedSetId,
} from './validate/row-filter-validation';

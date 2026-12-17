import {
  aiSummaryRegion,
  aiSummaryRelatedData,
  aiSummarySourceReferences,
  hasAiSummaryBody,
  canonicalizeJson,
  isChineseLocale,
  isEnglishLocale,
  resolveDataSourceFields,
  type AiSummaryProps,
  type DataSnapshot,
  type FieldDefinition,
  type Row,
  type Page,
  type EffectiveQuery,
  type TabSelections,
  ownEntry,
} from '@metriccanvas/page/internal';
import type {
  PageDataSnapshots,
  FilterValue,
  FilterValues,
  TimePointFilterValue,
  TimeRangeFilterValue,
} from '../../../../runtime/src';
import type { AiSummaryContextInfo, AiSummaryDataSource } from '../types';
import { semanticHtmlInstructions } from '../../../../widgets/src/internal';

export const AI_SUMMARY_RUNTIME_CONTEXT = Symbol('metriccanvas.aiSummaryRuntime');
export interface AiSummaryRuntimeContext {
  page: Page;
  pageRevision?: string;
  documentKey: string;
  filters: FilterValues;
  queries: ReadonlyMap<string, EffectiveQuery>;
  tabs: TabSelections;
  locale?: string;
}
export type AiSummaryRuntimeReader = () => AiSummaryRuntimeContext | undefined;

export interface AiSummaryGenerationInput {
  key: string;
  owner: string;
  question: string;
  contextInfo: AiSummaryContextInfo;
  initialBody?: string;
}

const OUTPUT_INSTRUCTION_ZH = `只根据所给查询条件、字段含义与结果分析，不补造事实。注意各数据源结果范围与查询状态。返回完整纯文本或受控 semantic HTML。${semanticHtmlInstructions()}`;
const OUTPUT_INSTRUCTION_EN_PREFIX =
  'Analyze strictly based on the provided query filters, field semantics, and results without fabricating facts. ' +
  'Note each data source result scope and query status. ' +
  'Respond in English using complete plain text or controlled semantic HTML.';
const OUTPUT_INSTRUCTION_EN = `${OUTPUT_INSTRUCTION_EN_PREFIX} ${semanticHtmlInstructions()}`;

function outputInstruction(locale?: string): string {
  return isEnglishLocale(locale) ? OUTPUT_INSTRUCTION_EN : OUTPUT_INSTRUCTION_ZH;
}

/** 后端可用相同确定性输入生成首屏正文的绑定标识；输入不含请求时间或随机 ID。 */
export function aiSummaryInputKey(question: string, contextInfo: AiSummaryContextInfo): string {
  return canonicalizeJson({ version: 1, question, contextInfo });
}

type RelatedDefinition = NonNullable<AiSummaryProps['relatedData']>[string];

function readySummaryInputs(
  related: Readonly<Record<string, RelatedDefinition>>,
  snapshots: PageDataSnapshots,
): Array<[string, RelatedDefinition, DataSnapshot]> | undefined {
  const inputs: Array<[string, RelatedDefinition, DataSnapshot]> = [];
  for (const [id, definition] of Object.entries(related)) {
    const snapshot = snapshots.get(definition.source);
    if (!snapshot || snapshot.status === 'loading') {
      return undefined;
    }
    inputs.push([id, definition, snapshot]);
  }
  return inputs;
}

export function assembleGenerationInput(
  props: AiSummaryProps,
  componentId: string,
  snapshots: PageDataSnapshots,
  runtime: AiSummaryRuntimeContext,
): AiSummaryGenerationInput | undefined {
  if (hasAiSummaryBody(props)) {
    return undefined;
  }
  const region = props.scope ? regionIdentity(runtime.page, componentId) : undefined;
  if (props.scope && !region) {
    return undefined;
  }
  const related = aiSummaryRelatedData(runtime.page, props, runtime.tabs, componentId);
  const inputs = readySummaryInputs(related, snapshots);
  if (!inputs) {
    return undefined;
  }
  const question = `${props.promptTemplate ?? ''}\n\n${outputInstruction(runtime.locale)}`;
  const contextInfo: AiSummaryContextInfo = {
    pageId: runtime.page.id,
    pageRevision: runtime.pageRevision ?? '',
    componentId,
    ...(runtime.locale && !isChineseLocale(runtime.locale) ? { locale: runtime.locale } : {}),
    sectionIds:
      aiSummarySourceReferences(props) || props.relatedData
        ? []
        : [...(props.relatedSections ?? [])].sort(),
    ...(region ? { region } : {}),
    timeFilters: headerTimeFilters(runtime),
    dataSources: inputs
      .sort(([a], [b]): number => a.localeCompare(b))
      .map(([id, definition, snapshot]): AiSummaryDataSource => summaryDataSource(id, definition, snapshot, runtime)),
  };
  const inputKey = aiSummaryInputKey(question, contextInfo);
  const key = canonicalizeJson({ document: runtime.documentKey, input: inputKey });
  return {
    key,
    owner: `${runtime.page.id}/${componentId}`,
    question,
    contextInfo,
    ...(props.initial?.inputKey === inputKey ? { initialBody: props.initial.body } : {}),
  };
}

function regionIdentity(page: Page, componentId: string): AiSummaryContextInfo['region'] {
  const region = aiSummaryRegion(page, componentId);
  return region ? { kind: region.kind, id: region.id, sectionId: region.sectionId } : undefined;
}

function summaryDataSource(
  id: string,
  definition: RelatedDefinition,
  snapshot: DataSnapshot,
  runtime: AiSummaryRuntimeContext,
): AiSummaryDataSource {
  const source = runtime.page.dataSources[definition.source];
  const available = resolveDataSourceFields(source);
  const fields = Object.fromEntries(
    definition.fields.map((binding): [string, FieldDefinition & { label: string }] => [
      binding.field,
      { ...available[binding.field], label: binding.term },
    ]),
  );
  const query = runtime.queries.get(definition.source);
  return {
    id: definition.source,
    description: definition.description || id,
    fields,
    ...(query ? { query } : {}),
    resultScope:
      source.source.type === 'inline' ||
      (source.source.type === 'query' && source.source.resultScope === 'complete')
        ? 'complete'
        : 'window',
    result: selectSnapshot(
      snapshot,
      definition.fields.map((binding): string => binding.field),
    ),
  };
}

function selectSnapshot(snapshot: DataSnapshot, fields: string[]): DataSnapshot {
  if (snapshot.status !== 'ready') {
    return structuredClone(snapshot);
  }
  return {
    ...snapshot,
    rows: snapshot.rows.map((row): Row =>
      Object.fromEntries(fields.map((field): [string, Row[string]] => [field, ownEntry(row, field) ?? null])),
    ),
  };
}

function headerTimeFilters(runtime: AiSummaryRuntimeContext): Record<string, FilterValue> {
  const ids = new Set(
    runtime.page.sections.flatMap((section): string[] =>
      section.components.flatMap((component): string[] =>
        component.type === 'reportHeader' ? (component.props.filterIds ?? []) : [],
      ),
    ),
  );
  return Object.fromEntries(
    [...ids].sort().flatMap((id): [] | [[string, TimePointFilterValue | TimeRangeFilterValue]] => {
      const value = runtime.filters.get(id);
      return value != null && (value.type === 'timePoint' || value.type === 'timeRange')
        ? [[id, value]]
        : [];
    }),
  );
}

import {
  componentCatalogEntry,
  type QueryFieldDefinition,
  type DqeQueryDefinition,
  type DataRow,
} from '../../page-bridge';
import {
  recommendComponents,
  type ComponentCandidate,
  type ResultShape,
} from './component-selection';

/** 工作台局部构造输入，不携带整页装配、口径分组或服务端编排。 */
export interface ComponentInput {
  dataSourceId: string;
  title?: string;
  fields: Record<string, QueryFieldDefinition>;
  query: DqeQueryDefinition;
  initial?: { capturedAt: string; rows: DataRow[]; totalCount?: number };
  pinnedComponent?: ComponentCandidate['type'];
}
interface LocalComponent {
  id: string;
  type: ComponentCandidate['type'];
  layout: { span: number };
  data: { main: string };
  props: Record<string, unknown>;
}

export function resultShapeOfUnit(unit: Pick<ComponentInput, 'fields' | 'initial'>): ResultShape {
  const scalars = scalarFieldsOf(unit.fields);
  const dimensions = scalars.filter(({ definition }): boolean => definition.role === 'dimension');
  const measures = scalars.filter(({ definition }): boolean => definition.role === 'measure');
  return {
    dimensionCount: dimensions.length,
    measureCount: measures.length,
    hasTimeDimension: dimensions.some(
      ({ definition }): boolean => definition.type === 'date' || definition.type === 'datetime',
    ),
    ...(unit.initial === undefined
      ? {}
      : { rowCount: unit.initial.totalCount ?? unit.initial.rows.length }),
  };
}

/** 只构造一个通过目录准入的组件；调用方保留现有布局并整体校验页面。 */
export function constructComponent(
  unit: ComponentInput,
  type: ComponentCandidate['type'],
): { ok: true; component: LocalComponent } | { ok: false; message: string } {
  const candidate = recommendComponents(resultShapeOfUnit(unit), { pinned: type }).find(
    (item): boolean => item.type === type,
  );
  if (!candidate?.ok) {
    return { ok: false, message: candidate?.reasons.join(';') ?? '未知组件类型' };
  }
  return { ok: true, component: buildComponent(unit, candidate) };
}

interface NamedField {
  fieldId: string;
  definition: Extract<QueryFieldDefinition, { role: 'dimension' | 'measure' }>;
}

function scalarFieldsOf(fields: Record<string, QueryFieldDefinition>): NamedField[] {
  return Object.entries(fields).flatMap(([fieldId, definition]): NamedField[] =>
    definition.role === 'detail' ? [] : [{ fieldId, definition }],
  );
}

function labelOf(field: NamedField): string {
  return field.definition.label ?? field.fieldId;
}

interface BuildFieldContext {
  scalars: NamedField[];
  dimensions: NamedField[];
  measures: NamedField[];
  timeDimension?: NamedField;
  title: { title?: string };
}

function buildChartComponentProps(
  type: ComponentCandidate['type'],
  ctx: BuildFieldContext,
): Record<string, unknown> | null {
  const { title, dimensions, measures, timeDimension } = ctx;
  const series = (): Array<{ field: string; label: string }> =>
    measures.map((measure): { field: string; label: string } => ({
      field: measure.fieldId,
      label: labelOf(measure),
    }));
  switch (type) {
    case 'metricCard':
      return {
        ...title,
        variant: measures.length === 1 ? 'primaryDetail' : 'compactStack',
        rows: measures.map((measure): { label: string; valueField: string } => ({
          label: labelOf(measure),
          valueField: measure.fieldId,
        })),
      };
    case 'barChart':
      return { ...title, categoryField: dimensions[0]?.fieldId, series: series() };
    case 'lineChart':
      return { ...title, xField: (timeDimension ?? dimensions[0])?.fieldId, series: series() };
    case 'pieChart':
      return { ...title, categoryField: dimensions[0]?.fieldId, valueField: measures[0]?.fieldId };
    case 'gauge':
      return { ...title, valueField: measures[0]?.fieldId };
    default:
      return null;
  }
}

function buildListComponentProps(
  type: ComponentCandidate['type'],
  ctx: BuildFieldContext,
): Record<string, unknown> | null {
  const { title, scalars, dimensions, measures } = ctx;
  switch (type) {
    case 'table':
      return {
        ...title,
        columns: scalars.map((field): { field: string; title: string } => ({
          field: field.fieldId,
          title: labelOf(field),
        })),
      };
    case 'rankingCard':
    case 'rankingDetailCard':
      return { ...title, nameField: dimensions[0]?.fieldId, valueField: measures[0]?.fieldId };
    case 'keyValuePanel':
      return {
        ...title,
        items: scalars.map((field): { label: string; field: string } => ({
          label: labelOf(field),
          field: field.fieldId,
        })),
      };
    case 'categoryBreakdown':
      return {
        ...title,
        categoryField: dimensions[0]?.fieldId,
        columns: measures.map((field): { label: string; field: string } => ({
          label: labelOf(field),
          field: field.fieldId,
        })),
      };
    default:
      return null;
  }
}

/**
 * 按组件选择构造组件声明。字段绑定按结果字段契约的声明顺序确定，
 * 宽度先写下组件能力目录的 defaultSpan 作为比例基线（实际宽度由分区装箱
 * 换算，见 laidOut），可见标题统一走 props.title。
 * 支持面与 component-selection 的准入集合保持一致；可选语义
 * （变化值、徽标、说明等）一律不自动绑定，避免猜测字段语义。
 */
function buildComponent(unit: ComponentInput, candidate: ComponentCandidate): LocalComponent {
  const entry = componentCatalogEntry(candidate.type);
  const scalars = scalarFieldsOf(unit.fields);
  const dimensions = scalars.filter(({ definition }): boolean => definition.role === 'dimension');
  const measures = scalars.filter(({ definition }): boolean => definition.role === 'measure');
  const timeDimension = dimensions.find(
    ({ definition }): boolean => definition.type === 'date' || definition.type === 'datetime',
  );
  const title =
    entry.title === 'unsupported' || unit.title === undefined ? {} : { title: unit.title };
  const ctx: BuildFieldContext = { scalars, dimensions, measures, timeDimension, title };
  const props =
    buildChartComponentProps(candidate.type, ctx) ?? buildListComponentProps(candidate.type, ctx);
  if (!props) {
    // 准入与构造支持集合必须同步，不能向用户暴露未实现的构造。
    throw new Error(`装配不支持的组件类型：${candidate.type}`);
  }
  return {
    id: `${unit.dataSourceId}-${kebabCase(candidate.type)}`,
    type: candidate.type,
    layout: { span: entry.defaultSpan },
    data: { main: unit.dataSourceId },
    props,
  };
}

function kebabCase(value: string): string {
  return value.replaceAll(/[A-Z]/gu, (letter): string => `-${letter.toLowerCase()}`);
}

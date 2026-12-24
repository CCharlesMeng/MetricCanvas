import type { Block, DataBlock, JsonRecord, TableBlock } from './model';

interface ComponentTarget {
  componentId: string;
}
interface NewComponent extends ComponentTarget {
  sectionId: string;
  span?: number;
  title?: string;
}
export interface ChildRecipe extends ComponentTarget {
  dataSourceId: string;
  componentType: string;
  span?: number;
  title?: string;
}
export interface ColumnTarget extends ComponentTarget {
  fieldId: string;
  slot?: string;
}
interface FilterTarget {
  filterId: string;
}
export type DimensionBinding = { dataSourceId: string } & (
  | { queryField: string }
  | { levelQueryFields: Record<string, string> }
);
export interface DateBinding {
  dataSourceId: string;
  target: string;
  queryField?: string;
  window?: unknown;
}
interface DateFilter extends FilterTarget {
  declaration: JsonRecord;
  bindings: DateBinding[];
  headerId?: string;
}
interface DateFilterUpdate extends FilterTarget {
  declaration?: JsonRecord;
  changes?: JsonRecord;
  bindings?: DateBinding[];
  headerId?: string;
}
interface RangeFilter extends FilterTarget {
  declaration: JsonRecord;
  bindings: Array<{ dataSourceId: string } & JsonRecord>;
}
interface RangeFilterUpdate extends FilterTarget {
  declaration?: JsonRecord;
  changes?: JsonRecord;
  bindings?: Array<{ dataSourceId: string } & JsonRecord>;
}

interface PageEdits {
  set_title: ComponentTarget & { title: string };
  set_component_layout: ComponentTarget & { changes: JsonRecord };
  set_properties: ComponentTarget & { properties: JsonRecord };
  set_series_label: ComponentTarget & { index: number; label: string };
  set_metric_row: ComponentTarget & {
    index: number;
    properties: JsonRecord;
    rows?: 'rows' | 'secondaryRows';
  };
  set_table_column: ColumnTarget & { properties: JsonRecord };
  move_component: ComponentTarget & { sectionId: string; beforeId?: string };
  set_page_layout: { layout: string };
  change_component_type: ComponentTarget & { componentType: string };
  add_text: NewComponent & { body: string; variant?: string; bodyFormat?: string };
  add_field_text: NewComponent & { dataSourceId: string; fieldId: string; variant?: string };
  add_map_chart: NewComponent & {
    dataSourceId: string;
    nameField: string;
    valueField: string;
    map: string;
    nameMap?: Record<string, string>;
  };
  add_composite_card: NewComponent & {
    children: ChildRecipe[];
    variant?: string;
    titleIcon?: unknown;
    dividers?: unknown;
  };
  add_tab_container: NewComponent & {
    tabs: Array<{ id: string; label: string; children: ChildRecipe[] }>;
    variant?: string;
    defaultTab?: string;
    initialTabUrlParam?: string;
  };
  remove_component: ComponentTarget;
  add_dimension_filter: FilterTarget &
    JsonRecord & { bindings: DimensionBinding[]; declaration?: JsonRecord };
  update_dimension_filter: FilterTarget & { bindings?: DimensionBinding[]; changes?: JsonRecord };
  remove_dimension_filter: FilterTarget;
  set_table_link: ColumnTarget & { navigate: JsonRecord };
  remove_table_link: ColumnTarget;
  add_date_filter: DateFilter;
  update_date_filter: DateFilterUpdate;
  remove_date_filter: FilterTarget;
  set_report_header_filters: { headerId: string; filterIds: string[] };
  set_ioc_header: { header: unknown; dashboardToolbar?: unknown };
  set_time_program: FilterTarget & { declaration: JsonRecord; queries: Record<string, JsonRecord> };
  set_url_input_validation: { enabled: boolean };
  add_number_range_filter: RangeFilter;
  update_number_range_filter: RangeFilterUpdate;
}

export type Edit<K extends keyof PageEdits = keyof PageEdits> = {
  [P in K]: PageEdits[P] & { type: P };
}[K];
export type SummaryEdit = NewComponent & {
  type: 'add_ai_summary';
  generation: string;
  promptTemplate: string;
  relatedData: unknown;
  variant?: string;
};
export type SectionEdit = { sectionId: string } & (
  | { type: 'add_section'; blocks: Block[]; title: string; container?: string; beforeId?: string }
  | { type: 'set_section'; changes: JsonRecord }
  | { type: 'move_section'; beforeId?: string }
  | { type: 'remove_section'; componentIds: string[] }
  | { type: 'add_source_component'; block: DataBlock }
);
export interface ResultEdit {
  type: 'add_result_component';
  sectionId: string;
  resultRef: string;
  block: DataBlock;
}
export type TableEdit = { block: TableBlock; resultRefs: Record<string, string> } & (
  | { type: 'add_multislot_table'; sectionId: string }
  | { type: 'extend_multislot_table'; componentId: string }
);
export type Operation = { id: string; dependsOn?: string[] } & (
  | Edit
  | SummaryEdit
  | SectionEdit
  | ResultEdit
  | TableEdit
);
export type { NewComponent, PageEdits };

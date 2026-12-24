/** Open JSON at operation boundaries, row cells and uninspected component properties. */
export type JsonRecord = Record<string, unknown>;

export interface QueryLeaf extends JsonRecord {
  filterBindings?: Record<string, JsonRecord>;
}
export interface Query extends QueryLeaf {
  timeModes?: { cases: Record<string, QueryLeaf> };
  body?: { dsl_list: JsonRecord[] };
  resultBindings?: Array<{ source: string }>;
}

export interface InitialRows {
  rows: JsonRecord[];
  totalCount?: number | null;
}
export interface QuerySource {
  type: 'query';
  resultScope?: string;
  query: Query;
  initial?: InitialRows;
}
interface PagedSource {
  members: Record<string, { source: string }>;
  initial?: InitialRows;
}

interface PagedUnion extends PagedSource {
  type: 'pagedUnion';
}

export interface PagedJoin extends PagedSource {
  type: 'pagedJoin';
  projection: Record<string, { member: string; field: string }>;
  domainMember: string;
  ordinalField?: string;
  rowKey: string;
  ordering: { sortableFields?: string[] };
}
export interface DataSource {
  fields: Record<string, JsonRecord>;
  source: QuerySource | ({ type: 'inline' } & InitialRows) | PagedJoin | PagedUnion;
  compute?: Array<{ op: string; source?: string }>;
}
export type Sources = Record<string, DataSource>;

/** FULL_RECORDS_SCHEMA validates source and rows. Request and status are extra evidence. */
export interface ResultRecord {
  source: DataSource & { source: QuerySource };
  rows: JsonRecord[];
  totalCount: number | null;
  relations?: JsonRecord[];
  request?: unknown;
  status?: unknown;
}
export type Records = Record<string, ResultRecord | null | undefined>;

export interface ComponentProps extends JsonRecord {
  components?: Component[];
  tabs?: Array<{ component?: Component; components?: Component[] }>;
  filterIds?: string[];
  relatedData?: Record<string, { source: string }>;
  pagination?: { mode: string };
  actions?: JsonRecord[];
  series?: JsonRecord[];
  rows?: JsonRecord[];
  secondaryRows?: JsonRecord[];
  columns?: TableColumn[];
}
export interface TableColumn extends JsonRecord {
  children?: TableColumn[];
}
export interface Component {
  id: string;
  type: string;
  layout: { span: number; layer?: string; connectPrevious?: boolean };
  props: ComponentProps;
  data?: Record<string, string>;
}
export interface Section {
  id: string;
  title?: string | JsonRecord;
  container?: string;
  columnTracks?: unknown;
  components: Component[];
}

/** Mutable working copy. New edits are validated against the page contract before acceptance. */
export interface DraftPage extends JsonRecord {
  id: string;
  schemaVersion: string;
  layout?: string;
  layoutForm?: string;
  sections: Section[];
  detailViews?: Array<{ mode: string; components?: Component[] }>;
  dataSources: Sources;
  filters?: JsonRecord[];
  params?: JsonRecord[] | { query?: { times?: JsonRecord[] } };
}

export interface MetricChange {
  field: string;
  label: string;
  evidenceRef: string;
}
export interface MetricSummary {
  kind: 'metric-summary';
  variant?: string;
  metrics: Array<{ field: string; label?: string; changes?: MetricChange[] }>;
}
export interface RecordList {
  kind: 'record-list';
  density?: string;
  subtitle?: string;
  columns?: Array<{ field: string; align?: string; visual?: string }>;
  toolbar?: { search?: { fields: string[] } };
}
export interface RankingDetail {
  kind: 'ranking-detail';
  variant?: string;
  nameField?: string;
  valueField?: string;
  changeField?: string;
  descriptionField?: string;
  badgeFields?: string[];
}
export interface TextBlock {
  id: string;
  type: 'text';
  title?: string;
  body: string;
  bodyFormat?: string;
  variant?: string;
}
export interface DataBlock {
  id: string;
  type: 'data';
  title: string;
  source: string;
  fields: string[];
  component?: string;
  intent?: string;
  purpose?: string;
  width?: string;
  match?: { field: string; equals: string | number | boolean };
  presentation?:
    | MetricSummary
    | RecordList
    | RankingDetail
    | { kind: 'bar-comparison'; horizontal?: boolean; stacked?: boolean };
}
export interface TableBlock extends DataBlock {
  rowKey: string;
  tableSlots: Record<string, { source: string; fields: string[] }>;
  periods: Record<string, { start: string; end: string; granularity: string }>;
  pagination?: { mode: 'local' | 'query'; pageSize?: number };
}
export type Block = DataBlock | TableBlock | TextBlock;

/** composeEnvelope checks only the id. The individual block schema runs in composeBlock. */
export interface PendingSection {
  id: string;
  title?: string;
  pattern: string;
  container?: string;
  blocks: Array<{ id: string; title?: unknown }>;
}

export interface OperationOutcome extends JsonRecord {
  id: string;
  status: 'applied' | 'unchanged' | 'failed' | 'skipped';
  issues: JsonRecord[];
  adjustments: unknown[];
}
export interface CandidateResult extends JsonRecord {
  status: 'changed' | 'unchanged' | 'failed' | 'partial' | 'invalid_request' | 'invalid_baseline';
  document: DraftPage | null;
  documentChanged?: boolean;
  operations: OperationOutcome[];
  issues: JsonRecord[];
}

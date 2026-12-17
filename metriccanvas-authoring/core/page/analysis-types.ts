/** Open page and Schema objects are inspected before validation. Named analysis records stay typed. */
export type Json = Record<string, unknown>;

export function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function recordOf(value: unknown): Json {
  return isRecord(value) ? value : {};
}

export function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function ownValue<T>(
  items: Readonly<Record<string, T>> | null,
  id: string,
): T | undefined {
  return items && Object.hasOwn(items, id) ? items[id] : undefined;
}

export interface AnalysisRequest extends Json {
  dataSourceId: string;
  businessDomain: string;
  metrics: Array<{ kind: 'metric'; name: string }>;
  groupBy: string[];
  filters: Array<{ dimension: string; values: string[] }>;
  time: Json | null;
}
// Scanning can precede validation, so absence of a source must not hide declared fields.
export interface SourceProjection extends Json {
  fields?: Record<string, Json>;
}
export interface SourceDeclaration extends SourceProjection {
  fields: Record<string, Json>;
  source: Json;
  compute?: unknown[];
}
export interface ResultRecord extends Json {
  resultRef: string;
  status: string;
  source?: SourceDeclaration;
  request: AnalysisRequest;
  rows?: Json[];
}
export interface BoundRecord extends ResultRecord {
  source: SourceDeclaration;
}

export interface AttributedScope {
  groupBy: string[];
  time: Json | null;
  provenance: { documentSha256: string; sourceId: string; reference: string };
}

export interface AnalysisDocument extends Json {
  id: string;
  dataSources: Record<string, SourceDeclaration>;
  filters?: Array<{ id: string }>;
}
export type AnalysisIndexes = Record<
  'byRequirement' | 'byDataRequest' | 'byResult' | 'byUse',
  Record<string, number[]>
>;

export interface DataUse {
  path: string;
  componentId: string;
  componentType: string;
  label: string;
  kind: string;
  source?: string;
  slot?: string;
  field?: string;
  recordListField?: string;
  declaration?: { filterId?: string; paramId?: string };
  bindingRole?: 'navigation';
}
export interface AnalysisRequirement {
  id: string;
  text: string;
  evidence?: Array<{ from: number; to: number; quote: string }>;
}
export interface AnalysisIssue {
  [key: string]: string;
  code: string;
  path: string;
  message: string;
}
export interface BaselineIdentity {
  documentSha256: string;
  source: 'file' | 'working-copy';
  pageId: string;
  workVersion?: number;
  binding?: Json;
  schemaSha256: string;
  schemaSerialization: 'JSON.stringify(product-page-schema)';
  materialSha256: string | null;
}
export interface StableDataUse extends DataUse {
  useId: string;
  identityAmbiguous: boolean;
  pointers: string[];
  roles: string[];
  labels: string[];
}
export interface AnalysisLink {
  requirementId: string;
  dataRequestId: string;
  useId: string;
  outputField: string;
  resultRef?: string;
}
export interface AnalysisResultReference extends Json {
  fields: Record<string, Json>;
}
export interface AnalysisReport {
  format: 'metriccanvas-analysis/1';
  baseline: BaselineIdentity;
  execution: 'not-run';
  uses: StableDataUse[];
  sources: Json;
  requirements: AnalysisRequirement[];
  dataRequests: AnalysisRequest[];
  links: AnalysisLink[];
  results: AnalysisResultReference[];
  indexes: AnalysisIndexes;
  reading: Json;
  diagnostics: Array<Json>;
  gaps: Json[];
}
export interface AnalysisInput {
  document: AnalysisDocument;
  schema: Json;
  baseline: BaselineIdentity;
  materialText?: string;
  requirements?: AnalysisRequirement[];
  dataRequests?: AnalysisRequest[];
  links?: AnalysisLink[];
  resultRecords?: Record<string, ResultRecord>;
  context?: Json;
  priorReport?: AnalysisReport;
  componentIds?: string[];
}
export function issue(code: string, path: string, message: string): AnalysisIssue {
  return { code, path, message };
}

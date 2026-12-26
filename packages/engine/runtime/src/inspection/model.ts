import type { QueryObservation } from '@metriccanvas/data-execution/runtime';
import type { DataSnapshot, QueryError } from '@metriccanvas/page/internal';

export interface DataIssue {
  dataSourceId: string;
  code: QueryError['code'];
  message: string;
  detail?: { upstreamCode: string } | { path: string };
}

export interface InspectionRecord extends QueryObservation {
  purpose: 'screen' | 'candidate' | 'preview' | 'export';
  disposition?: 'pending' | 'adopted' | 'expired' | 'recovered' | 'cancelled' | 'unavailable';
  roots?: string[];
  generation?: number;
  trigger?: 'initialRead' | 'refresh' | 'viewChange' | 'filterChange' | 'activation';
}

export interface SourceInspection {
  id: string;
  origin: QueryObservation['origin'] | 'initial' | 'inline' | 'receipt' | 'local' | 'unknown';
  status: DataSnapshot['status'] | 'inactive' | 'waiting' | 'cancelled';
  rows?: number;
  totalCount?: number;
  error?: DataIssue;
  warnings: string[];
  warningCount?: number;
  failedMembers?: string[];
  blockedBy?: string[];
  recoveredFrom?: QueryError['code'];
  fact?: QueryObservation;
  snapshotShape?: QueryObservation['shape'];
  initialFields?: QueryObservation['fields'];
  dependencies: string[];
}

export interface DataInspection {
  pageId: string;
  revisionId?: string;
  sources: SourceInspection[];
  fieldLabels: Record<string, Record<string, string>>;
  components: Array<{
    id: string;
    title: string;
    section?: string;
    slots: Record<string, string>;
    fields: string[];
    upstream: string[];
  }>;
  dropped: number;
  history: InspectionRecord[];
}

/** One owner per mount. Unavailable and healthy are intentionally distinct. */
export interface DataInspector {
  read: () => DataInspection | undefined;
  currentIssues: () => readonly DataIssue[] | undefined;
  /** Opaque local identity, invalid at the next read attempt. Never serialized. */
  issueToken?: (sourceId: string) => object | undefined;
  subscribe: (listener: () => void) => () => void;
}

const messages: Record<QueryError['code'], string> = {
  DQE_CONFIG_ERROR: 'Invalid query configuration',
  DQE_FILTER_BINDING_ERROR: 'Invalid filter binding',
  DQE_AUTH_REQUIRED: 'Authentication required',
  DQE_FORBIDDEN: 'Permission denied',
  DQE_CANCELLED: 'Cancelled',
  DQE_TIMEOUT: 'Query timed out',
  DQE_QUERY_REJECTED: 'Query rejected',
  DQE_CANDIDATE_LIMIT_EXCEEDED: 'Candidate limit exceeded',
  DQE_TRANSPORT_ERROR: 'Transport failed',
  DQE_ENVELOPE_ERROR: 'Invalid response envelope',
  DQE_ITEM_ERROR: 'Invalid response item',
  DQE_FIELD_MAPPING_ERROR: 'Missing mapped field',
  DQE_ROW_CONTRACT_ERROR: 'Invalid result structure',
  UNKNOWN: 'Query failed',
};

export function safeIssue(id: string, error: QueryError, fact?: QueryObservation): DataIssue {
  const code = Object.hasOwn(messages, error.code) ? error.code : 'UNKNOWN';
  const issue: DataIssue = { dataSourceId: id, code, message: messages[code] };
  if (fact?.errorCode !== code) {
    return issue;
  }
  if (fact.path) {
    return { ...issue, message: 'Invalid time parameter', detail: { path: fact.path } };
  }
  if (fact.upstreamCode && fact.upstreamCode !== 'SUCCESS') {
    return { ...issue, detail: { upstreamCode: fact.upstreamCode } };
  }
  return issue;
}

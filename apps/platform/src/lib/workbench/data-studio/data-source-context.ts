import type {
  DataContextFieldCandidate,
  DataContextPort,
  DataContextSnapshot,
} from '../../integration/contract';

export interface ResolvedDataCatalog {
  metrics: DataContextFieldCandidate[];
  dimensions: DataContextFieldCandidate[];
  objectFields: DataContextFieldCandidate[];
  source: 'portal' | 'page-and-local';
}

const LOCAL_PREVIEW_METRICS: readonly DataContextFieldCandidate[] = [
  {
    queryField: '净商务折扣（原价）',
    label: '净商务折扣',
    type: 'number',
    role: 'measure',
    defaultFormat: 'percent-1',
  },
  {
    queryField: '框架执行率',
    label: '框架执行率',
    type: 'number',
    role: 'measure',
    defaultFormat: 'percent-1',
  },
  {
    queryField: '区域结算价毛利率(付费口径)',
    label: '结算毛利率',
    type: 'number',
    role: 'measure',
    defaultFormat: 'percent-1',
  },
  {
    queryField: '测算销毛率',
    label: '测算毛利率',
    type: 'number',
    role: 'measure',
    defaultFormat: 'percent-1',
  },
  {
    queryField: '重大高风险合同率',
    label: '重大高风险合同率',
    type: 'number',
    role: 'measure',
    defaultFormat: 'percent-1',
  },
  {
    queryField: '商审SDT平均决策时长',
    label: '平均决策时长',
    type: 'number',
    role: 'measure',
    defaultFormat: 'number-1',
  },
  {
    queryField: '已闭环任务数(投标-商务-合同)',
    label: '已闭环任务数',
    type: 'number',
    role: 'measure',
  },
  {
    queryField: '决策闭环任务总数(投标-商务-合同)',
    label: '决策闭环任务总数',
    type: 'number',
    role: 'measure',
  },
  { queryField: '合同总数', label: '合同总数', type: 'number', role: 'measure' },
];

const LOCAL_PREVIEW_DIMENSIONS: readonly DataContextFieldCandidate[] = [
  { queryField: '地区部', label: '地区部', type: 'string', role: 'dimension' },
  { queryField: '代表处', label: '代表处', type: 'string', role: 'dimension' },
  { queryField: '决策业务类型', label: '业务类型', type: 'string', role: 'dimension' },
  { queryField: '客户名称', label: '客户名称', type: 'string', role: 'dimension' },
  { queryField: '项目名称', label: '项目名称', type: 'string', role: 'dimension' },
];

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function toCandidateType(value: unknown): DataContextFieldCandidate['type'] {
  switch (value) {
    case 'string':
    case 'number':
    case 'money':
    case 'date':
    case 'datetime':
      return value;
    default:
      return undefined;
  }
}

function toCandidateCurrency(value: unknown): DataContextFieldCandidate['currency'] {
  return value === 'CNY' || value === 'USD' ? value : undefined;
}

function mergeCandidates(
  lists: ReadonlyArray<readonly DataContextFieldCandidate[] | undefined>,
): DataContextFieldCandidate[] {
  const byQueryField = new Map<string, DataContextFieldCandidate>();
  for (const list of lists) {
    if (!list) {
      continue;
    }
    for (const item of list) {
      const key = item.queryField.trim();
      if (!key) {
        continue;
      }
      const existing = byQueryField.get(key);
      const trimmedLabel = item.label?.trim() ?? '';
      if (!existing) {
        byQueryField.set(key, {
          ...item,
          queryField: key,
          label: trimmedLabel.length > 0 ? trimmedLabel : key,
        });
        continue;
      }
      if (!existing.label || existing.label === existing.queryField) {
        byQueryField.set(key, {
          ...existing,
          ...item,
          queryField: key,
          label: trimmedLabel.length > 0 ? trimmedLabel : existing.label,
          currency: item.currency ?? existing.currency,
        });
        continue;
      }
      if (!existing.currency && item.currency) {
        byQueryField.set(key, { ...existing, currency: item.currency });
      }
    }
  }
  return [...byQueryField.values()];
}

function fieldMetaFromSource(ds: Record<string, unknown>): Map<string, DataContextFieldCandidate> {
  const result = new Map<string, DataContextFieldCandidate>();
  const fields = asRecord(ds.fields);
  if (!fields) {
    return result;
  }
  for (const raw of Object.values(fields)) {
    const def = asRecord(raw);
    if (!def || typeof def.queryField !== 'string' || !def.queryField.trim()) {
      continue;
    }
    const qf = def.queryField.trim();
    const currency = toCandidateCurrency(def.currency);
    result.set(qf, {
      queryField: qf,
      label: typeof def.label === 'string' && def.label.trim() ? def.label.trim() : qf,
      type: toCandidateType(def.type),
      role: def.role === 'measure' ? 'measure' : 'dimension',
      ...(currency ? { currency } : {}),
      defaultFormat: typeof def.defaultFormat === 'string' ? def.defaultFormat : undefined,
    });
  }
  return result;
}

function pushFieldCandidates(
  rawList: unknown,
  meta: ReadonlyMap<string, DataContextFieldCandidate>,
  target: DataContextFieldCandidate[],
  fallbackType: DataContextFieldCandidate['type'],
  fallbackRole: DataContextFieldCandidate['role'],
): void {
  if (!Array.isArray(rawList)) {
    return;
  }
  for (const item of rawList as readonly unknown[]) {
    if (typeof item !== 'string' || !item.trim()) {
      continue;
    }
    target.push(
      meta.get(item) ?? { queryField: item, label: item, type: fallbackType, role: fallbackRole },
    );
  }
}

function collectFromSingleDataSource(
  ds: Record<string, unknown>,
  metrics: DataContextFieldCandidate[],
  dimensions: DataContextFieldCandidate[],
  objectFieldsByType: Map<string, DataContextFieldCandidate[]>,
): void {
  const query = asRecord(asRecord(ds.source)?.query);
  const dslList = Array.isArray(asRecord(query?.body)?.dsl_list)
    ? (asRecord(query?.body)?.dsl_list as unknown[])
    : [];
  const dsl = asRecord(dslList[0]);
  if (!dsl) {
    return;
  }
  const meta = fieldMetaFromSource(ds);

  if (dsl.query_type === 'object') {
    const objType = typeof dsl.object_type === 'string' ? dsl.object_type.trim() : '';
    const target = objectFieldsByType.get(objType) ?? [];
    objectFieldsByType.set(objType, target);
    pushFieldCandidates(dsl.output_fields, meta, target, 'string', 'dimension');
    return;
  }

  pushFieldCandidates(dsl.output_metrics, meta, metrics, 'number', 'measure');
  pushFieldCandidates(dsl.output_dims, meta, dimensions, 'string', 'dimension');
}

/** Extracts candidate metrics, dimensions, and object fields from all dataSources already on the page. */
export function extractPageDataContext(doc: Record<string, unknown>): DataContextSnapshot {
  const dataSources = asRecord(doc.dataSources);
  const metrics: DataContextFieldCandidate[] = [];
  const dimensions: DataContextFieldCandidate[] = [];
  const objectFieldsByType = new Map<string, DataContextFieldCandidate[]>();

  if (dataSources) {
    for (const raw of Object.values(dataSources)) {
      const ds = asRecord(raw);
      if (ds) {
        collectFromSingleDataSource(ds, metrics, dimensions, objectFieldsByType);
      }
    }
  }
  return { metrics, dimensions, objectFieldsByType: Object.fromEntries(objectFieldsByType) };
}

function objectFieldsForType(
  snapshot: DataContextSnapshot | null,
  key: string,
): readonly DataContextFieldCandidate[] | undefined {
  const fields = snapshot?.objectFieldsByType;
  return key && fields && Object.hasOwn(fields, key) ? fields[key] : undefined;
}

function readWindowLocalSnapshot(): DataContextSnapshot | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const raw = (window as unknown as { __METRICCANVAS_DATA_CONTEXT__?: DataContextSnapshot })
    .__METRICCANVAS_DATA_CONTEXT__;
  return raw && typeof raw === 'object' ? raw : null;
}

/**
 * Resolves read-only candidate metrics/dimensions/object fields:
 * 1) Portal `dataContext` port when provided;
 * 2) Always merges items already present on the page;
 * 3) Falls back to local preview snapshot when no external portal port is wired.
 */
export async function resolveDataContextCatalog(input: {
  document: Record<string, unknown>;
  kind: 'metric' | 'object' | 'composite' | 'inline';
  objectType?: string;
  dataContextPort?: DataContextPort;
  signal?: AbortSignal;
}): Promise<ResolvedDataCatalog> {
  const pageSnap = extractPageDataContext(input.document);
  let portalSnap: DataContextSnapshot | null = null;
  if (input.dataContextPort && (input.kind === 'metric' || input.kind === 'object')) {
    try {
      portalSnap = await input.dataContextPort.read(
        { kind: input.kind, objectType: input.objectType },
        input.signal,
      );
    } catch {
      portalSnap = null;
    }
  }

  const localSnap = portalSnap ? null : readWindowLocalSnapshot();
  const objKey = input.objectType?.trim() ?? '';
  const useBuiltinFallback = !portalSnap;

  return {
    metrics: mergeCandidates([
      portalSnap?.metrics,
      pageSnap.metrics,
      localSnap?.metrics,
      useBuiltinFallback ? LOCAL_PREVIEW_METRICS : undefined,
    ]),
    dimensions: mergeCandidates([
      portalSnap?.dimensions,
      pageSnap.dimensions,
      localSnap?.dimensions,
      useBuiltinFallback ? LOCAL_PREVIEW_DIMENSIONS : undefined,
    ]),
    objectFields: mergeCandidates([
      objectFieldsForType(portalSnap, objKey),
      objectFieldsForType(pageSnap, objKey),
      objectFieldsForType(localSnap, objKey),
    ]),
    source: portalSnap ? 'portal' : 'page-and-local',
  };
}

export function findCatalogCandidate(
  candidates: readonly DataContextFieldCandidate[],
  queryField: string,
): DataContextFieldCandidate | undefined {
  const target = queryField.trim();
  return candidates.find((item): boolean => item.queryField === target);
}

import type { DataGatewayResult, RuntimeDataGateway } from '@metriccanvas/engine';
import type { EffectiveQuery, Row } from '@metriccanvas/page/internal';
type QueryDiagnosticContext = NonNullable<Parameters<RuntimeDataGateway['fetchData']>[1]>;
const candidateRows = [
  { code: 'direct', name: '直营', weight: 1 },
  { code: 'direct', name: '直营', weight: 2 },
  { code: 'partner', name: '伙伴', weight: 1 },
  { code: 'online', name: '线上', weight: 1 },
  { code: 'partner', name: '伙伴', weight: 2 },
];
const organizations = [
  ['north', 100],
  ['shanghai', 40],
  ['beijing', 60],
  ['south', 80],
  ['shenzhen', 30],
] as const;
function selected(query: EffectiveQuery, field: string): readonly string[] | undefined {
  const item = query.filterValues.find(
    (value): boolean => value.target === 'dimension' && value.queryField === field,
  );
  return item?.target === 'dimension' ? item.values.map(String) : undefined;
}

function isSecondCandidateWindow(query: EffectiveQuery): boolean {
  const pagination = query.pagination;
  return pagination !== undefined && pagination.offset === pagination.limit;
}

/** Complete pagination and failures are synthetic; no production DQE or dictionary endpoint. */
export function createSourceCandidatesPreview(state = 'ready'): {
  dataGateway: RuntimeDataGateway;
  requests: EffectiveQuery[];
} {
  const requests: EffectiveQuery[] = [];
  let pageFailed = false;
  const dataGateway: RuntimeDataGateway = {
    async fetchData(query, context, signal): Promise<DataGatewayResult> {
      signal?.throwIfAborted();
      requests.push(structuredClone(query));
      if (
        context?.dataSourceIds?.some(
          (id): boolean => id === 'service-options' || id.endsWith('-service-options'),
        )
      ) {
        if (state === 'candidate-pending') {
          await untilCancelled(signal);
        }
        if (state === 'candidate-error') {
          throw Object.assign(new Error('合成候选请求失败'), { code: 'DQE_UPSTREAM_ERROR' });
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('metriccanvas:source-candidate-window', {
              detail: { ...context.sourceCandidates, dataSourceIds: context.dataSourceIds },
            }),
          );
        }
        if (state === 'page-failure' && isSecondCandidateWindow(query) && !pageFailed) {
          pageFailed = true;
          throw Object.assign(new Error('合成续页失败'), { code: 'DQE_UPSTREAM_ERROR' });
        }
        return serviceWindow(query, context, state);
      }
      if (context?.dataSourceIds?.includes('channel-options')) {
        if (state === 'error') {
          throw Object.assign(new Error('合成候选查询失败'), { code: 'DQE_UPSTREAM_ERROR' });
        }
        const rows = state === 'empty' ? [] : candidateRows;
        const offset = query.pagination?.offset ?? 0;
        const limit = query.pagination?.limit ?? rows.length;
        const totalCount = state === 'incomplete' && offset > 0 ? rows.length + 1 : rows.length;
        return { rows: rows.slice(offset, offset + limit), totalCount };
      }
      return organizationRows(query);
    },
  };
  return { dataGateway, requests };
}

interface OrganizationRow {
  [key: string]: string | number;
  org: (typeof organizations)[number][0];
  amount: number;
}

function organizationRows(query: EffectiveQuery): {
  rows: OrganizationRow[];
  totalCount: number;
} {
  const org = selected(query, 'org') ?? selected(query, 'office');
  const channel = selected(query, 'channel');
  let multiplier: number;
  if (channel?.includes('partner')) {
    multiplier = 2;
  } else if (channel?.includes('online')) {
    multiplier = 3;
  } else {
    multiplier = 1;
  }
  const rows = organizations
    .filter(([value]): boolean => !org || org.includes(value))
    .map(
      ([orgName, amount]): OrganizationRow => ({
        org: orgName,
        amount: amount * multiplier,
      }),
    );
  return { rows, totalCount: rows.length };
}

function serviceWindow(
  query: EffectiveQuery,
  context: QueryDiagnosticContext,
  state: string,
): { rows: Row[]; totalCount: number } {
  const offset = query.pagination?.offset ?? 0;
  const limit = query.pagination?.limit ?? 10;
  const scope = selected(query, '范围')?.[0] ?? '甲';
  let size: number;
  if (state === 'empty') {
    size = 0;
  } else if (scope === '乙') {
    size = 12;
  } else {
    size = 25;
  }
  const values = Array.from(
    { length: size },
    (_, index): string => `${scope}云服务${String(index + 1).padStart(2, '0')}`,
  );
  const members = query.tableFilters?.find(
    (value): boolean => value.target === 'dimension' && value.queryField === '云服务',
  );
  const match = query.search?.query ?? '';
  const order = query.body.dsl_list[0]?.order as { type?: string } | undefined;
  if (order?.type === 'desc') {
    values.reverse();
  }
  const includesPayment = Object.hasOwn(query.fieldMappings, 'net-payment');
  const rows = values
    .filter(
      (value): boolean =>
        value.includes(match) &&
        (members?.target !== 'dimension' || members.values.includes(value)),
    )
    .map((service): Row => {
      const row: Row = { service };
      if (includesPayment) {
        row['net-payment'] = 100;
      }
      return row;
    });
  const totalCount =
    rows.length +
    Number(state === 'incomplete' && context.sourceCandidates?.kind === 'page' && offset > 0);
  return { rows: rows.slice(offset, offset + limit), totalCount };
}

function untilCancelled(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_resolve, reject): void => {
    signal?.throwIfAborted();
    signal?.addEventListener('abort', (): void => reject(signal.reason), { once: true });
  });
}

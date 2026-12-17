<script lang="ts">
  import { RuntimeView } from '@metriccanvas/engine/ui';
  import type { DataGatewayResult, RuntimeDataGateway } from '@metriccanvas/engine';
  import fullDocument from '../../../../../../pages/capabilities/table/table-joins-union-and-recovery.json';
  import type { EffectiveQuery, PageSection, TableColumnNode } from '@metriccanvas/page/internal';
  const sourceSection = fullDocument.sections.find(
    (section): boolean => section.id === 'paged-join-progressive',
  );
  if (!sourceSection) {
    throw new Error('列筛选演示缺少分页关联分区');
  }
  const baseSection = structuredClone(sourceSection) as unknown as PageSection;
  const tableComponent = baseSection.components.find(
    (component): boolean => component.id === 'pjp-projects-table',
  );
  if (tableComponent?.type === 'table') {
    tableComponent.props.columns = tableComponent.props.columns.map((column): TableColumnNode =>
      column.kind !== 'group' && column.field === 'project-name'
        ? {
            ...column,
            link: true,
            navigate: {
              href: '/pages/project-detail',
              query: { 'project-id': { source: 'row', field: 'project-id' } },
            },
          }
        : column,
    );
  }
  const document = {
    schemaVersion: fullDocument.schemaVersion,
    id: 'paged-join-progressive',
    layout: fullDocument.layout,
    meta: fullDocument.meta,
    dataSources: {
      'pjp-project-approvals': fullDocument.dataSources['pjp-project-approvals'],
      'pjp-project-information': fullDocument.dataSources['pjp-project-information'],
      'pjp-projects': fullDocument.dataSources['pjp-projects'],
    },
    sections: [baseSection],
  };
  import { createPagedJoinPreview } from '../../../../fixtures/query-join-gateway';

  interface Pending {
    kind: 'selection' | 'supplement';
    resolve: () => void;
    reject: (cause: Error) => void;
  }
  let waiting = $state.raw<Pending[]>([]);
  let holdSelection = $state(false);
  let lastNavigation = $state('');
  const preview = createPagedJoinPreview();
  const gateway: RuntimeDataGateway = {
    async fetchData(query, context, signal): Promise<DataGatewayResult> {
      const kind = queryKind(query);
      if (kind === 'supplement' || holdSelection) {
        await hold(kind, signal);
      }
      return preview.dataGateway.fetchData(query, context, signal);
    },
  };
  function queryKind(query: EffectiveQuery): Pending['kind'] {
    return 'project-status' in query.fieldMappings ? 'supplement' : 'selection';
  }
  function hold(kind: Pending['kind'], signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject): void => {
      const entry: Pending = { kind, resolve, reject };
      waiting = [...waiting, entry];
      signal?.addEventListener(
        'abort',
        (): void => {
          waiting = waiting.filter((item): boolean => item !== entry);
          reject(new Error('合成查询已取消'));
        },
        { once: true },
      );
    });
  }
  function release(kind: Pending['kind'], fail = false): void {
    const entry = waiting.find((item): boolean => item.kind === kind);
    if (!entry) {
      return;
    }
    waiting = waiting.filter((item): boolean => item !== entry);
    if (fail) {
      entry.reject(Object.assign(new Error('合成补充查询失败'), { code: 'DQE_FORBIDDEN' }));
    } else {
      entry.resolve();
    }
  }
</script>

<svelte:head><title>级联表格渐进补列 · 合成数据</title></svelte:head>
<aside aria-label="合成查询控制">
  <p>主查询确定当前页后先显示已就绪列；补充列返回后原位补齐。此演示不连接真实 DQE。</p>
  <label><input type="checkbox" bind:checked={holdSelection} />暂停选页请求</label>
  <button disabled={!waiting.some((item): boolean => item.kind === 'selection')} onclick={(): void => release('selection')}>返回选页结果</button>
  <button disabled={!waiting.some((item): boolean => item.kind === 'supplement')} onclick={(): void => release('supplement')}>返回下一批补列</button>
  <button disabled={!waiting.some((item): boolean => item.kind === 'supplement')} onclick={(): void => release('supplement', true)}>补列失败</button>
  <output data-last-navigation>{lastNavigation}</output>
</aside>
<RuntimeView
  {document}
  dataGateway={gateway}
  navigation={{
    navigate(target): boolean {
      lastNavigation = target.href;
      return true;
    },
  }}
/>

<style>
  aside { display:flex; flex-wrap:wrap; align-items:center; gap:12px; padding:16px 24px; background:#fff; border-bottom:1px solid #e4e4e7; }
  p { flex-basis:100%; margin:0; }
  button { padding:6px 12px; font:inherit; }
</style>

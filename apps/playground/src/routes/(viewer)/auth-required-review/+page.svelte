<script lang="ts">
  import {
    RuntimeView,
    type AuthRequiredEvent,
    type RuntimeViewEvent,
  } from '@metriccanvas/engine/ui';
  import { createDqeGateway } from '@metriccanvas/engine/dqe';

  const baseDocument = {
    schemaVersion: '6.143',
    id: 'auth-required-review',
    layout: 'dashboard',
    dataSources: {
      records: {
        fields: {
          record: { type: 'string', role: 'dimension', queryField: '审批记录ID' },
          amount: { type: 'number', role: 'measure', queryField: '审批金额' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  query_type: 'object',
                  object_type: 'Demo/Approval Details',
                  output_fields: ['审批记录ID', '审批金额'],
                  order: { offset: 0, limit: 5, order_by_field: '审批记录ID', type: 'asc' },
                },
              ],
            },
          },
        },
      },
    },
    sections: [
      {
        id: 'main',
        components: [
          {
            id: 'timeout-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'records' },
            props: {
              title: '审批记录 · 合成数据',
              columns: [
                { field: 'record', title: '审批记录ID' },
                { field: 'amount', title: '审批金额' },
              ],
              rowKey: 'record',
            },
          },
        ],
      },
    ],
  };

  let attempt = $state(0);
  let instance = $state(0);
  let enabled = $state(true);
  const activeDocument = $derived(
    attempt === 0 ? baseDocument : { ...baseDocument, id: `${baseDocument.id}-${attempt}` },
  );
  let status = 200;
  let sends = $state(0);
  let handled = $state(0);
  const events = $state<RuntimeViewEvent[]>([]);
  const dataGateway = createDqeGateway({
    fetchImpl: async (): Promise<Response> => {
      sends++;
      const current = status;
      await new Promise((resolve): ReturnType<typeof setTimeout> => setTimeout(resolve, 80));
      if (current !== 200) {
        return new Response(null, { status: current });
      }
      return Response.json({
        retCode: 'CBC.0000',
        results: [
          {
            code: 'SUCCESS',
            total_count: 1,
            data: [
              {
                审批记录ID: `合成请求${sends}`,
                商务编号: 'DEMO',
                特价审批通过时间: '2025-01-01',
                区域: '合成区域',
                审批金额: 100,
                预算金额: 200,
              },
            ],
          },
        ],
      });
    },
  });
  function requireAuth(_event: AuthRequiredEvent): void {
    handled++;
  }
  function request(next: number): void {
    status = next;
    attempt++;
  }
  function reenter(): void {
    status = 200;
    attempt = 0;
    instance++;
  }
</script>

<svelte:head><title>DQE 登录处理 · 本地仿真</title></svelte:head>
<aside>
  <h1>DQE 401 / 403 / 419 页面失效</h1>
  <p>本地 HTTP 仿真；处理方法只记录调用，不跳转真实登录页。没有真实业务数据。</p>
  <label><input type="checkbox" bind:checked={enabled}/>传入 onAuthRequired</label>
  {#each [401, 403, 419, 500] as value}<button onclick={(): void => request(value)}>发送 {value}</button>{/each}
  <button onclick={reenter}>模拟登录后重新进入</button>
  <output data-auth-count>处理次数：{handled}</output>
  <output data-send-count>请求次数：{sends}</output>
  <pre data-auth-events>{JSON.stringify(events.filter((event): event is AuthRequiredEvent => event.type === 'auth-required'))}</pre>
</aside>
{#key instance}
  <RuntimeView
    document={activeDocument}
    {dataGateway}
    onAuthRequired={enabled ? requireAuth : undefined}
    onevent={(event): number => events.push(event)}
  />
{/key}

<style>
  aside {padding:16px 24px;background:#edf5ff;display:flex;align-items:center;gap:12px;flex-wrap:wrap;}
  h1,p,pre {flex-basis:100%;margin:0;}
  h1 {font-size:20px;}
  button {padding:6px 12px;}
</style>

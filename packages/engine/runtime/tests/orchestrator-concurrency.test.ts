import { describe, expect, it, vi } from 'vitest';
import { type Page } from '@metriccanvas/page';
import { type EffectiveQuery, type Row } from '@metriccanvas/page/internal';
import { createFilterState } from '../src/filter-state';
import { orchestrate, type PageDataSnapshots } from '../src/orchestrator';
import { type DataGateway } from '../src/ports';
import type { DataGatewayResult } from '@metriccanvas/data-execution';
import type { FixtureBatch } from './required-fixture';

interface QueryTable {
  id: string;
  type: 'table';
  layout: { span: number };
  data: { main: string };
  props: { columns: Array<{ field: string; title: string }>; pagination: { mode: 'query' } };
}

describe('cancel-stale-queries', (): void => {
  const flush = (): Promise<unknown> =>
    new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

  interface GatewayCall {
    query: EffectiveQuery;
    signal: AbortSignal | undefined;
    resolve: (result: { rows: Row[]; totalCount?: number }) => void;
    reject: (cause: unknown) => void;
  }

  /** 可控挂起的假网关:每次执行登记一条调用,由测试决定何时以何种方式结算。 */
  function controllableGateway(): { gateway: DataGateway; calls: GatewayCall[] } {
    const calls: GatewayCall[] = [];
    const gateway: DataGateway = {
      fetchData(query, _diagnosticContext, signal): Promise<DataGatewayResult> {
        return new Promise((resolve, reject): void => {
          calls.push({ query, signal, resolve, reject });
        });
      },
    };
    return { gateway, calls };
  }

  /** 让一条调用表现得像真实适配器:中止即按 DQE_CANCELLED 拒绝。 */
  function honorAbort(call: GatewayCall): void {
    call.signal?.addEventListener('abort', (): void => {
      call.reject(Object.assign(new Error('DQE 请求已被取消'), { code: 'DQE_CANCELLED' }));
    });
  }

  function dimension(
    name: string,
    values: string[],
  ): { readonly type: 'dimension'; readonly dimension: string; readonly values: string[] } {
    return { type: 'dimension', dimension: name, values } as const;
  }

  function singleSourcePage(): Page {
    return {
      schemaVersion: '6.5',
      id: 'cancel-single',
      filters: [{ id: 'fa', type: 'dimension', dimension: 'product', label: '产品' }],
      dataSources: {
        alpha: {
          fields: {
            amount: { queryField: '金额', type: 'number', role: 'measure' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['金额'],
                    filter: { dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
              filterBindings: {
                fa: { target: 'dimension', queryField: '产品' },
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
              id: 'card',
              type: 'metricCard',
              layout: { span: 4 },
              data: { main: 'alpha' },
              props: { rows: [{ label: '金额', valueField: 'amount' }] },
            },
          ],
        },
      ],
    };
  }

  function twoSourcePage(): Page {
    const document = singleSourcePage();
    return {
      ...document,
      id: 'cancel-two-sources',
      filters: [
        ...(document.filters ?? []),
        { id: 'fb', type: 'dimension', dimension: 'region', label: '地区' },
      ],
      dataSources: {
        ...document.dataSources,
        beta: {
          fields: {
            count: { queryField: '数量', type: 'number', role: 'measure' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['数量'],
                    filter: { dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
              filterBindings: {
                fb: { target: 'dimension', queryField: '地区' },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            ...document.sections[0].components,
            {
              id: 'card-beta',
              type: 'metricCard',
              layout: { span: 4 },
              data: { main: 'beta' },
              props: { rows: [{ label: '数量', valueField: 'count' }] },
            },
          ],
        },
      ],
    };
  }

  /** 两个数据源共享同一查询定义与分页声明:生效查询去重后共享一次执行。 */
  function dedupPaginationPage(): Page {
    const querySource = {
      fields: {
        region: { queryField: '地区', type: 'string', role: 'dimension' },
        revenue: { queryField: '收入', type: 'number', role: 'measure' },
      },
      source: {
        type: 'query',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['地区'],
                output_metrics: ['收入'],
                filter: { dims: [], metrics: [] },
                order: { offset: 0, limit: 10 },
              },
            ],
          },
        },
      },
    } as const;
    const table = (id: string, source: string): QueryTable => ({
      id,
      type: 'table' as const,
      layout: { span: 6 },
      data: { main: source },
      props: {
        columns: [{ field: 'region', title: '地区' }],
        pagination: { mode: 'query' as const },
      },
    });
    return {
      schemaVersion: '6.5',
      id: 'cancel-dedup',
      dataSources: {
        list: JSON.parse(JSON.stringify(querySource)) as Page['dataSources'][string],
        'list-copy': JSON.parse(JSON.stringify(querySource)) as Page['dataSources'][string],
      },
      sections: [
        {
          id: 'main',
          components: [table('table-list', 'list'), table('table-copy', 'list-copy')],
        },
      ],
    };
  }

  describe('筛选状态变化时取消过期生效查询(issue #53)', (): void => {
    it('手动取消数据网关请求时静默结束，随后修改筛选仍可取数', async (): Promise<void> => {
      const { gateway, calls } = controllableGateway();
      const filters = createFilterState();
      const pushes: PageDataSnapshots[] = [];
      const diagnostic = vi.spyOn(console, 'error');
      const unsubscribe = orchestrate(singleSourcePage(), gateway, filters).subscribe(
        (value): number => pushes.push(value),
      );
      try {
        const manual = new AbortController();
        manual.abort();
        calls[0].reject(manual.signal.reason);
        await flush();
        expect(diagnostic).not.toHaveBeenCalled();
        expect(pushes.at(-1)?.get('alpha')).toMatchObject({
          status: 'error',
          error: { code: 'DQE_CANCELLED' },
        });

        filters.write('fa', dimension('product', ['手机']));
        calls[1].resolve({ rows: [{ amount: 7 }] });
        await flush();
        expect(pushes.at(-1)?.get('alpha')).toMatchObject({
          status: 'ready',
          rows: [{ amount: 7 }],
        });
      } finally {
        unsubscribe();
        diagnostic.mockRestore();
      }
    });

    it('同一查询定义连续快速筛选:每个过期请求被真中止,取消不进入错误态,只落最终结果', async (): Promise<void> => {
      const { gateway, calls } = controllableGateway();
      const filters = createFilterState();
      const pushes: PageDataSnapshots[] = [];
      const unsubscribe = orchestrate(singleSourcePage(), gateway, filters).subscribe(
        (value): number => pushes.push(value),
      );

      expect(calls).toHaveLength(1);
      honorAbort(calls[0]);

      filters.write('fa', dimension('product', ['手机']));
      expect(calls).toHaveLength(2);
      expect(calls[0].signal?.aborted).toBe(true);
      expect(calls[1].signal?.aborted).toBe(false);
      honorAbort(calls[1]);

      filters.write('fa', dimension('product', ['平板']));
      expect(calls).toHaveLength(3);
      expect(calls[1].signal?.aborted).toBe(true);
      expect(calls[2].signal?.aborted).toBe(false);

      calls[2].resolve({ rows: [{ amount: 3 }], totalCount: 1 });
      await flush();

      expect(pushes.at(-1)?.get('alpha')).toEqual({
        status: 'ready',
        rows: [{ amount: 3 }],
        totalCount: 1,
      });
      // 已取消请求按 DQE_CANCELLED 拒绝,但不得成为用户可见错误:全程无 error 快照。
      expect(pushes.every((snapshot): boolean => snapshot.get('alpha')?.status !== 'error')).toBe(
        true,
      );
      unsubscribe();
    });

    it('取消失败(旧请求无视中止后完成):迟到结果不覆盖新结果', async (): Promise<void> => {
      const { gateway, calls } = controllableGateway();
      const filters = createFilterState();
      const pushes: PageDataSnapshots[] = [];
      const unsubscribe = orchestrate(singleSourcePage(), gateway, filters).subscribe(
        (value): number => pushes.push(value),
      );

      filters.write('fa', dimension('product', ['手机']));
      expect(calls[0].signal?.aborted).toBe(true);

      calls[1].resolve({ rows: [{ amount: 9 }], totalCount: 1 });
      await flush();
      expect(pushes.at(-1)?.get('alpha')).toEqual({
        status: 'ready',
        rows: [{ amount: 9 }],
        totalCount: 1,
      });

      // 旧请求不响应中止,迟到完成:结果被丢弃,新结果保持不变。
      calls[0].resolve({ rows: [{ amount: 1 }], totalCount: 1 });
      await flush();
      expect(pushes.at(-1)?.get('alpha')).toEqual({
        status: 'ready',
        rows: [{ amount: 9 }],
        totalCount: 1,
      });
      expect(
        pushes.every((snapshot): boolean => {
          const alpha = snapshot.get('alpha');
          return alpha?.status !== 'ready' || alpha.rows[0]?.amount !== 1;
        }),
      ).toBe(true);
      unsubscribe();
    });

    it('旧请求先完成:结果正常落快照,随后筛选变化重新执行且不受影响', async (): Promise<void> => {
      const { gateway, calls } = controllableGateway();
      const filters = createFilterState();
      const pushes: PageDataSnapshots[] = [];
      const unsubscribe = orchestrate(singleSourcePage(), gateway, filters).subscribe(
        (value): number => pushes.push(value),
      );

      calls[0].resolve({ rows: [{ amount: 1 }], totalCount: 1 });
      await flush();
      expect(pushes.at(-1)?.get('alpha')).toEqual({
        status: 'ready',
        rows: [{ amount: 1 }],
        totalCount: 1,
      });

      filters.write('fa', dimension('product', ['手机']));
      expect(pushes.at(-1)?.get('alpha')).toEqual({ status: 'loading' });
      // 已完成的请求不存在可中止对象,新请求正常执行。
      expect(calls).toHaveLength(2);
      calls[1].resolve({ rows: [{ amount: 2 }], totalCount: 1 });
      await flush();
      expect(pushes.at(-1)?.get('alpha')).toEqual({
        status: 'ready',
        rows: [{ amount: 2 }],
        totalCount: 1,
      });
      unsubscribe();
    });

    it('不同查询定义之间不误取消:只中止被筛选触及的数据源', async (): Promise<void> => {
      const { gateway, calls } = controllableGateway();
      const filters = createFilterState();
      const pushes: PageDataSnapshots[] = [];
      const unsubscribe = orchestrate(twoSourcePage(), gateway, filters).subscribe(
        (value): number => pushes.push(value),
      );

      expect(calls).toHaveLength(2);
      const [alphaCall, betaCall] = calls;
      filters.write('fa', dimension('product', ['手机']));

      expect(alphaCall.signal?.aborted).toBe(true);
      expect(betaCall.signal?.aborted).toBe(false);

      betaCall.resolve({ rows: [{ count: 7 }], totalCount: 1 });
      await flush();
      expect(pushes.at(-1)?.get('beta')).toEqual({
        status: 'ready',
        rows: [{ count: 7 }],
        totalCount: 1,
      });
      unsubscribe();
    });

    it('去重共享执行:仍有成员在当前代次时不中止,迟到结果只落给未过期成员', async (): Promise<void> => {
      const { gateway, calls } = controllableGateway();
      const pushes: PageDataSnapshots[] = [];
      const stream = orchestrate(dedupPaginationPage(), gateway);
      const unsubscribe = stream.subscribe((value): number => pushes.push(value));

      // 两个数据源的生效查询相同,去重后共享一次执行。
      expect(calls).toHaveLength(1);

      stream.setQueryPage('list', 1);
      // list 的代次推进,但共享执行仍服务 list-copy,不得中止。
      expect(calls[0].signal?.aborted).toBe(false);
      expect(calls).toHaveLength(2);
      expect(calls[1].query.pagination).toEqual({ offset: 10, limit: 10 });

      calls[0].resolve({
        rows: [{ region: '第1页', revenue: 1 }],
        totalCount: 25,
      });
      await flush();
      // 共享执行的结果只落给仍在当前代次的 list-copy;list 等待新请求。
      expect(pushes.at(-1)?.get('list-copy')).toEqual({
        status: 'ready',
        rows: [{ region: '第1页', revenue: 1 }],
        totalCount: 25,
      });
      expect(pushes.at(-1)?.get('list')).toEqual({ status: 'loading' });

      calls[1].resolve({
        rows: [{ region: '第2页', revenue: 2 }],
        totalCount: 25,
      });
      await flush();
      expect(pushes.at(-1)?.get('list')).toEqual({
        status: 'ready',
        rows: [{ region: '第2页', revenue: 2 }],
        totalCount: 25,
      });
      unsubscribe();
    });

    it('复用同一回调重挂后，旧的退订句柄不能中止当前取数', async (): Promise<void> => {
      const { gateway, calls } = controllableGateway();
      const stream = orchestrate(singleSourcePage(), gateway);
      const received: PageDataSnapshots[] = [];
      const receive = (value: PageDataSnapshots): void => {
        received.push(value);
      };
      const first = stream.subscribe(receive);
      first();
      const second = stream.subscribe(receive);
      try {
        first();
        expect(calls).toHaveLength(2);
        expect(calls.at(1)?.signal?.aborted).toBe(false);
        calls.at(1)?.resolve({ rows: [{ amount: 7 }] });
        await flush();
        calls.at(0)?.resolve({ rows: [{ amount: 1 }] });
        await flush();
        expect(received.at(-1)?.get('alpha')).toMatchObject({
          status: 'ready',
          rows: [{ amount: 7 }],
        });
      } finally {
        second();
      }
    });

    it('中止通知内同步重挂使用新会话，旧会话释放不清空新订阅', (): void => {
      const { gateway, calls } = controllableGateway();
      const stream = orchestrate(singleSourcePage(), gateway);
      const receive = (): void => {};
      const first = stream.subscribe((): void => {});
      let second: (() => void) | undefined;
      calls.at(0)?.signal?.addEventListener('abort', (): void => {
        second = stream.subscribe(receive);
      });
      first();
      try {
        expect(calls).toHaveLength(2);
        expect(calls.at(1)?.signal?.aborted).toBe(false);
        expect(stream.getSourceProgram()).toBeDefined();
      } finally {
        second?.();
      }
      expect(calls.at(1)?.signal?.aborted).toBe(true);
    });

    it('最后一次退订后不返回旧的执行状态，刷新和翻页也不启动请求', (): void => {
      const { gateway, calls } = controllableGateway();
      const stream = orchestrate(singleSourcePage(), gateway);
      const stop = stream.subscribe((): void => {});
      stop();
      stream.refreshQuery('alpha');
      stream.refreshAllQueries?.();
      stream.setQueryPage('alpha', 2);
      stream.syncPresentation?.();
      expect(calls).toHaveLength(1);
      expect(stream.captureRawSnapshots().size).toBe(0);
      expect(stream.captureQueries().size).toBe(0);
      expect(stream.captureViews().size).toBe(0);
      expect(stream.captureProgress?.().size).toBe(0);
      expect(stream.getScreenProgress?.('alpha')).toBeUndefined();
      expect(stream.getQueryView('alpha')).toBeUndefined();
      expect(stream.getQueryPageSize('alpha')).toBeUndefined();
      expect(stream.getSourceProgram()).toBeUndefined();
    });

    it('运行时会话结束(页面卸载或页面修订切换):中止仍在运行的查询', (): void => {
      const { gateway, calls } = controllableGateway();
      const unsubscribe = orchestrate(twoSourcePage(), gateway).subscribe((): void => {});

      expect(calls).toHaveLength(2);
      expect(calls.every((call): boolean => call.signal?.aborted === false)).toBe(true);

      // 最后一个订阅方退订即会话结束(RuntimeView 在页面修订切换时同样走这里)。
      unsubscribe();
      expect(calls.every((call): boolean => call.signal?.aborted === true)).toBe(true);
    });

    it('取消失败的迟到越界分页结果不触发纠偏回查,不推进过期成员的代次', async (): Promise<void> => {
      const { gateway, calls } = controllableGateway();
      const pushes: PageDataSnapshots[] = [];
      const stream = orchestrate(dedupPaginationPage(), gateway);
      const unsubscribe = stream.subscribe((value): number => pushes.push(value));

      stream.setQueryPage('list', 5);
      expect(calls).toHaveLength(2);
      expect(calls[1].query.pagination).toEqual({ offset: 50, limit: 10 });

      stream.setQueryPage('list', 2);
      // 第 6 页请求已是唯一成员且过期,被中止;第 3 页请求在途。
      expect(calls[1].signal?.aborted).toBe(true);
      expect(calls).toHaveLength(3);
      expect(calls[2].query.pagination).toEqual({ offset: 20, limit: 10 });

      // 第 6 页请求无视中止迟到完成,offset 50 越界(总条数 25):过期结果
      // 不得触发纠偏回查,否则会推进代次、误取消在途的第 3 页请求。
      calls[1].resolve({ rows: [], totalCount: 25 });
      await flush();
      expect(calls).toHaveLength(3);
      expect(calls[2].signal?.aborted).toBe(false);

      calls[2].resolve({ rows: [{ region: '第3页', revenue: 3 }], totalCount: 25 });
      await flush();
      expect(pushes.at(-1)?.get('list')).toEqual({
        status: 'ready',
        rows: [{ region: '第3页', revenue: 3 }],
        totalCount: 25,
      });
      unsubscribe();
    });
  });
});

describe('snapshot-stream', (): void => {
  describe('统一页面快照流', (): void => {
    it('无数据组件页面同步推送空 Map，且不访问数据网关', (): void => {
      let calls = 0;
      const gateway: DataGateway = {
        async fetchData(): Promise<{ rows: never[]; totalCount: number }> {
          calls++;
          return { rows: [], totalCount: 0 };
        },
      };
      const stream = orchestrate(
        {
          schemaVersion: '6.5',
          id: 'text-only',
          dataSources: {},
          sections: [
            {
              id: 'content',
              components: [
                {
                  id: 'intro',
                  type: 'text',
                  layout: { span: 12 },
                  props: { body: '说明' },
                },
              ],
            },
          ],
        },
        gateway,
      );
      const pushes: Array<ReadonlyMap<string, unknown>> = [];

      stream.subscribe((value): number => pushes.push(value));
      stream.subscribe((value): number => pushes.push(value));

      expect(pushes).toHaveLength(2);
      expect(pushes[0]).toBe(pushes[1]);
      expect(pushes[0].size).toBe(0);
      expect(calls).toBe(0);
    });

    it('编排器保持冷流，多订阅者共享同一会话', async (): Promise<void> => {
      let calls = 0;
      const gateway: DataGateway = {
        async fetchData(): Promise<{ rows: Array<{ gmv: number }>; totalCount: number }> {
          calls++;
          return { rows: [{ gmv: 5 }], totalCount: 1 };
        },
      };
      const stream = orchestrate(
        {
          schemaVersion: '6.5',
          id: 'shared',
          dataSources: {
            sales: {
              fields: {
                gmv: {
                  queryField: '成交总额',
                  type: 'number',
                  role: 'measure',
                },
              },
              source: {
                type: 'query',
                query: {
                  language: 'dqe',
                  body: {
                    dsl_list: [
                      {
                        output_dims: [],
                        output_metrics: ['成交总额'],
                        filter: { dims: [], metrics: [] },
                        order: {},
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
                  id: 'card',
                  type: 'metricCard',
                  layout: { span: 4 },
                  data: { main: 'sales' },
                  props: { rows: [{ label: 'GMV', valueField: 'gmv' }] },
                },
              ],
            },
          ],
        },
        gateway,
      );

      expect(calls).toBe(0);
      const first: unknown[] = [];
      const second: unknown[] = [];
      stream.subscribe((value): number => first.push(value));
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      stream.subscribe((value): number => second.push(value));

      expect(calls).toBe(1);
      expect(second).toHaveLength(1);
      expect(second[0]).toBe(first.at(-1));
    });

    it('仅被关联数据引用的数据源也会执行', async (): Promise<void> => {
      let calls = 0;
      const stream = orchestrate(summaryPage(false), {
        async fetchData(): Promise<{
          rows: Array<{ office: string; missing: number }>;
          totalCount: number;
        }> {
          calls += 1;
          return { rows: [{ office: '华东', missing: 3 }], totalCount: 1 };
        },
      });
      const pushes: Array<ReadonlyMap<string, unknown>> = [];
      stream.subscribe((value): number => pushes.push(value));
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));

      expect(calls).toBe(1);
      expect(pushes.at(-1)?.get('inspection-progress')).toEqual({
        status: 'ready',
        rows: [{ office: '华东', missing: 3 }],
        totalCount: 1,
      });
    });

    it('普通组件和 AI 总结共享同一数据源时只执行一次', async (): Promise<void> => {
      let calls = 0;
      const stream = orchestrate(summaryPage(true), {
        async fetchData(): Promise<{
          rows: Array<{ office: string; missing: number }>;
          totalCount: number;
        }> {
          calls += 1;
          return { rows: [{ office: '华东', missing: 3 }], totalCount: 1 };
        },
      });
      stream.subscribe((): void => {});
      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      expect(calls).toBe(1);
    });
  });

  function summaryPage(includeTable: boolean): Page {
    return {
      schemaVersion: '6.5',
      id: 'summary-source',
      dataSources: {
        'inspection-progress': {
          fields: {
            office: { queryField: '代表处', type: 'string', role: 'dimension' },
            missing: { queryField: '未考察数', type: 'number', role: 'measure' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['代表处'],
                    output_metrics: ['未考察数'],
                    filter: { dims: [], metrics: [] },
                    order: {},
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
            ...(includeTable
              ? [
                  {
                    id: 'table',
                    type: 'table' as const,
                    layout: { span: 6 },
                    data: { main: 'inspection-progress' },
                    props: { columns: [{ field: 'office', title: '代表处' }] },
                  },
                ]
              : []),
            {
              id: 'summary',
              type: 'aiSummary' as const,
              layout: { span: 6 },
              props: {
                promptTemplate: '只使用输入数据。',
                relatedData: {
                  risk: {
                    source: 'inspection-progress',
                    description: '风险数据',
                    fields: [{ field: 'missing', term: '未考察数' }],
                  },
                },
              },
            },
          ],
        },
      ],
    };
  }
});

describe('dqe-orchestration', (): void => {
  function page(): Page {
    return {
      schemaVersion: '6.5',
      id: 'dqe-runtime',
      filters: [
        {
          id: 'level-filter',
          type: 'dimension',
          dimension: 'customer-level',
          default: ['卓越NA'],
        },
      ],
      dataSources: {
        overview: {
          fields: {
            'customer-level': {
              queryField: '客户级别',
              type: 'string',
              role: 'dimension',
            },
            'na-customer-count': {
              queryField: 'NA客户数',
              type: 'number',
              role: 'measure',
            },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['客户级别'],
                    output_metrics: ['NA客户数'],
                    filter: {
                      dims: [
                        {
                          dim_name: '客户级别',
                          dim_value_list: ['卓越NA', '战略NA'],
                        },
                      ],
                      metrics: [],
                    },
                    order: {},
                  },
                ],
              },
              filterBindings: {
                'level-filter': {
                  target: 'dimension',
                  queryField: '客户级别',
                },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'overview',
          components: [
            {
              id: 'card',
              type: 'metricCard',
              layout: { span: 4 },
              data: { main: 'overview' },
              props: {
                rows: [
                  {
                    label: '卓越',
                    valueField: {
                      data: 'main',
                      field: 'na-customer-count',
                      match: { field: 'customer-level', equals: '卓越NA' },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  describe('统一运行时编排 raw DQE 页面数据源', (): void => {
    it('把稳定字段契约和显式筛选绑定合成为 DQE 生效查询', async (): Promise<void> => {
      const received: EffectiveQuery[] = [];
      const gateway: DataGateway = {
        async fetchData(query): Promise<FixtureBatch<{ 'customer-level': string; 'na-customer-count': number }>> {
          received.push(query);
          return {
            rows: [{ 'customer-level': '卓越NA', 'na-customer-count': 15 }] satisfies Row[],
            totalCount: 1,
          };
        },
      };
      const filters = createFilterState();
      filters.write('level-filter', {
        type: 'dimension',
        dimension: 'customer-level',
        values: ['战略NA'],
      });
      const snapshots: unknown[] = [];
      const unsubscribe = orchestrate(page(), gateway, filters).subscribe((value): number =>
        snapshots.push(value),
      );

      await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
      unsubscribe();

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        language: 'dqe',
        fieldMappings: {
          'customer-level': {
            queryField: '客户级别',
            type: 'string',
            role: 'dimension',
          },
          'na-customer-count': {
            queryField: 'NA客户数',
            type: 'number',
            role: 'measure',
          },
        },
        filterValues: [
          {
            target: 'dimension',
            queryField: '客户级别',
            values: ['战略NA'],
          },
        ],
      });
      expect(snapshots.length).toBeGreaterThanOrEqual(2);
    });
  });
});

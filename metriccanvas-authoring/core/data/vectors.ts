export interface DataSelfTestVector {
  operation: 'query.prepare' | 'results.normalize.v2';
  input: Record<string, unknown>;
  expectedStatus: 'ok' | 'partial' | 'error';
  expectedDiagnostic?: string;
}

function makeHarnessSpec(dataContextVersion: string): Record<string, unknown> {
  return {
    question: '上个月各区域的 Tokens 请求量是多少？',
    description: '区域 Tokens 请求量对比',
    dataContextVersion,
    units: [
      {
        dataSourceId: 'result',
        businessDomain: '运营分析',
        metrics: [{ kind: 'metric', name: 'Tokens请求量' }],
        groupBy: ['区域'],
        filters: [],
        time: {
          granularity: 'month',
          start: '2026-08',
          end: '2026-08',
          providedBy: 'user',
        },
        title: '各区域 Tokens 请求量',
        intent: 'comparison',
        pinnedComponent: 'barChart',
      },
    ],
  };
}

function makeHarnessDataContext(): Record<string, unknown> {
  return {
    formatVersion: '1.1',
    id: 'authoring-harness-context',
    version: '2026-09-02.1',
    generatedAt: '2026-09-02T00:00:00.000Z',
    source: 'authoring-harness',
    executionEnvironments: [
      {
        id: 'dqe-primary',
        name: 'Harness DQE',
        language: 'dqe',
        endpointRef: 'dqe-primary',
        schemas: [
          {
            id: 'operations-analytics',
            name: '运营分析',
            description: 'Tokens 服务运营分析',
            metrics: [
              {
                name: 'Tokens请求量',
                type: 'number',
                description: '统计期内的模型调用请求次数',
                aliases: ['调用次数'],
                unit: '次',
                additivity: '可加',
                timeAggregation: '求和',
                isRatio: false,
                dimensions: ['区域'],
                nullable: false,
                sensitive: false,
              },
            ],
            objects: [
              {
                id: 'operations-surface',
                name: '运营分析语义面',
                kind: 'dataset',
                description: 'Tokens 请求量与区域维度',
                fields: [
                  {
                    name: '区域',
                    type: 'string',
                    description: '业务归属区域。取值域:华东、华南。',
                    aliases: ['大区'],
                    roleHints: ['dimension'],
                    nullable: false,
                    sensitive: false,
                  },
                  {
                    name: '统计周期',
                    type: 'date',
                    description: '按查询时间粒度展开的统计周期。支持的时间粒度:month。',
                    aliases: ['统计时间'],
                    roleHints: ['dimension', 'time'],
                    granularity: 'month',
                    nullable: false,
                    sensitive: false,
                  },
                ],
              },
            ],
            relationships: [],
            verifiedQueries: [],
          },
        ],
        constraints: {
          readOnly: true,
          maxRows: 1000,
          maxColumns: 20,
          maxQueriesPerBatch: 6,
          timeoutMs: 30000,
        },
        security: { scope: 'authoring-harness' },
      },
    ],
  };
}

export const DATA_SELF_TESTS: DataSelfTestVector[] = [
  {
    operation: 'query.prepare',
    input: {
      spec: makeHarnessSpec('2026-09-02.1'),
      dataContext: makeHarnessDataContext(),
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'query.prepare',
    input: {
      spec: makeHarnessSpec('stale-version'),
      dataContext: makeHarnessDataContext(),
    },
    expectedStatus: 'error',
    expectedDiagnostic: 'DATA_CONTEXT_VERSION_CHANGED',
  },
  {
    operation: 'results.normalize.v2',
    input: {
      spec: makeHarnessSpec('2026-09-02.1'),
      dataContext: makeHarnessDataContext(),
      executions: [
        {
          rows: [
            { 区域: '华东', Tokens请求量: 18 },
            { 区域: '华南', Tokens请求量: 12 },
          ],
          totalCount: 2,
          capturedAt: '2026-09-02T00:00:01.000Z',
        },
      ],
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'results.normalize.v2',
    input: {
      spec: makeHarnessSpec('2026-09-02.1'),
      dataContext: makeHarnessDataContext(),
      executions: [
        {
          code: 'SUCCESS',
          data: [
            { 区域: '华东', Tokens请求量: 18 },
            { 区域: '华南', Tokens请求量: 12 },
          ],
          total_count: 2,
          dqe: { limit: -1 },
        },
      ],
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'results.normalize.v2',
    input: {
      spec: makeHarnessSpec('2026-09-02.1'),
      dataContext: makeHarnessDataContext(),
      executions: [
        {
          code: 'DQE_TIMEOUT',
          retDesc: '查询执行超时',
          data: [],
          total_count: 0,
        },
      ],
    },
    expectedStatus: 'error',
    expectedDiagnostic: 'DQE_EXECUTION_FAILED',
  },
];

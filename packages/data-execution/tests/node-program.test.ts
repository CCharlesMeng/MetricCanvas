import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import type { JsonObject } from '@metriccanvas/page/internal';
import { gatewayConfig, readPageInput } from '../src/program-input';
import { requestBody } from './fixtures/dqe-body';
import { fixtureDocument, fixtureValue } from './fixtures/required';
import { executePageDataProgram } from '../src/node';
import { queryRowsFromPageRows } from '../src/query/query-rows';

const servers: ReturnType<typeof createServer>[] = [];
afterEach(async (): Promise<void> => {
  await Promise.all(
    servers.splice(0).map(
      (server): Promise<void> =>
        new Promise<void>((resolve): void => {
          server.close((): void => resolve());
          server.closeAllConnections();
        }),
    ),
  );
});

describe('Node metadata program', (): void => {
  it('keeps stdout empty and hides invalid deployment headers on failure', (): void => {
    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'packages/data-execution/src/program.ts'],
      {
        input: readFileSync('packages/page/fixtures/contract-valid/query-cascade-page.json'),
        encoding: 'utf8',
        env: {
          ...process.env,
          METRICCANVAS_DQE_ENDPOINT: 'http://127.0.0.1:1/dqe',
          METRICCANVAS_DQE_HEADERS: '{"authorization":"fixture-private",',
        },
      },
    );
    expect(child.status).toBe(1);
    expect(child.stdout).toBe('');
    expect(child.stderr).toBe('页面取数程序无法执行，请检查页面参数与部署配置。\n');
    expect(child.stderr).not.toContain('fixture-private');
  });

  it('calls HTTP DQE twice in order, passes trusted headers, and emits only complete metadata', async (): Promise<void> => {
    const calls: Array<{
      headers: string | undefined;
      item: JsonObject;
    }> = [];
    const server = createServer(async (req, res): Promise<void> => {
      let body = '';
      const chunks: AsyncIterable<Buffer> = req;
      for await (const chunk of chunks) {
        body += chunk;
      }
      const item = fixtureValue(requestBody(body).dsl_list[0]);
      calls.push({ headers: req.headers.authorization, item });
      const data =
        calls.length === 1
          ? [{ 客户名称: '客户', 项目名称: '项目', 商务编号: 'A', SDT成员决策时长: 2 }]
          : [{ 商务编号: 'A', 阶段名称: '代表处SDT', SDT成员决策时长: 0, SDT成员决策次数: 3 }];
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          retCode: 'CBC.0000',
          results: [{ code: 'SUCCESS', data, total_count: 1 }],
        }),
      );
    });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('server address');
    }
    const page = fixtureDocument(
      readFileSync('packages/page/fixtures/contract-valid/query-cascade-page.json', 'utf8'),
    );
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', 'packages/data-execution/src/program.ts'],
      {
        env: {
          ...process.env,
          METRICCANVAS_DQE_ENDPOINT: `http://127.0.0.1:${address.port}/dqe`,
          METRICCANVAS_DQE_HEADERS: JSON.stringify({ authorization: 'fixture-identity' }),
        },
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer): string => (stdout += chunk));
    child.stderr.on('data', (chunk: Buffer): string => (stderr += chunk));
    child.stdin.end(JSON.stringify(page));
    const [code] = await once(child, 'exit');
    expect(code).toBe(0);
    expect(stderr).toBe('');
    const result = fixtureDocument(stdout);
    expect(parsePage(result).ok).toBe(true);
    expect(Object.keys(result).sort()).toEqual(Object.keys(page).sort());
    expect(calls).toHaveLength(2);
    expect(calls.every((call): boolean => call.headers === 'fixture-identity')).toBe(true);
    const filter = calls[1].item.filter;
    if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
      throw new Error('Expected a DQE filter object');
    }
    expect(filter.dims).toEqual([{ dim_name: '商务编号', dim_value_list: ['A'] }]);
    const source = result.dataSources['project-efficiency-bottom5'].source;
    if (source.type !== 'query') {
      throw new Error('Expected the query source');
    }
    expect(fixtureValue(source.initial).rows[0]['商务编号']).toBe('A');
  });

  it('rejects an absent Node endpoint before any query', async (): Promise<void> => {
    const page = fixtureDocument(
      readFileSync('packages/page/fixtures/contract-valid/query-cascade-page.json', 'utf8'),
    );
    await expect(executePageDataProgram(page, {})).rejects.toThrow('绝对DQE地址');
  });

  it('round-trips grouped and nested query field mappings while excluding computed fields', (): void => {
    const rows = queryRowsFromPageRows([{ key: 'A', records: [{ amount: 0 }], derived: 7 }], {
      key: { type: 'string', role: 'dimension', nullable: false, queryField: '外部键' },
      records: {
        type: 'recordList',
        role: 'detail',
        nullable: false,
        queryField: '外部明细',
        items: {
          fields: {
            amount: { type: 'number', role: 'measure', nullable: false, queryField: '外部金额' },
          },
        },
      },
      derived: { type: 'number', role: 'measure', nullable: false },
    });
    expect(rows).toEqual([{ 外部键: 'A', 外部明细: [{ 外部金额: 0 }] }]);
  });
});

describe('Node program inputs', (): void => {
  it('leaves deployment defaults to the gateway', (): void => {
    expect(gatewayConfig({})).toStrictEqual({
      endpoint: undefined,
      headers: {},
      finalizationSource: undefined,
    });
  });

  it('parses request headers, timeout and finalization independently of page input', (): void => {
    const source = { body: { dsl_list: [] }, nameField: 'name', dateField: 'date' };
    const headers = { authorization: 'fixture' };
    const endpoint = 'https://example.invalid/dqe';
    expect(
      gatewayConfig({
        METRICCANVAS_DQE_ENDPOINT: endpoint,
        METRICCANVAS_DQE_HEADERS: JSON.stringify(headers),
        METRICCANVAS_DQE_TIMEOUT_MS: '240000',
        METRICCANVAS_FINALIZATION_SOURCE: JSON.stringify(source),
      }),
    ).toStrictEqual({ endpoint, headers, timeoutMs: 240000, finalizationSource: source });
  });

  it.each(['null', '0', '"value"', '[]', '{"name":1}', '{"name":null}'])(
    'rejects an invalid header map %s',
    (raw): void => {
      expect(
        (): ReturnType<typeof gatewayConfig> => gatewayConfig({ METRICCANVAS_DQE_HEADERS: raw }),
      ).toThrow('Invalid headers configuration');
    },
  );

  it.each(['0', '-1', 'Infinity', 'invalid', ''])('rejects timeout %j', (raw): void => {
    expect(
      (): ReturnType<typeof gatewayConfig> => gatewayConfig({ METRICCANVAS_DQE_TIMEOUT_MS: raw }),
    ).toThrow('Invalid timeout configuration');
  });

  it('propagates malformed finalization JSON to the process boundary', (): void => {
    expect(
      (): ReturnType<typeof gatewayConfig> =>
        gatewayConfig({ METRICCANVAS_FINALIZATION_SOURCE: '{' }),
    ).toThrow(SyntaxError);
  });

  it('decodes a split UTF-8 character after combining bytes and strings', async (): Promise<void> => {
    const bytes = Buffer.from('上海');
    const input = Readable.from([
      '{"title":"',
      bytes.subarray(0, 1),
      new Uint8Array(bytes.subarray(1)),
      '"}',
    ]);
    await expect(readPageInput(input)).resolves.toEqual({ title: '上海' });
  });

  it('rejects unsupported chunks before JSON decoding', async (): Promise<void> => {
    await expect(readPageInput(Readable.from([{}]))).rejects.toThrow('Invalid input chunk');
  });

  it('rejects an incomplete document without producing a partial value', async (): Promise<void> => {
    await expect(readPageInput(Readable.from(['{"title":']))).rejects.toThrow(SyntaxError);
  });
});

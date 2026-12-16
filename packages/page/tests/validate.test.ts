import type { SpawnSyncReturns } from 'node:child_process';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, basename } from 'node:path';
import type { RawComponentPage, RawPageFixture } from './fixtures/raw-page';
import type { PageParseResult } from '../src/validate';
import { describe, expect, it } from 'vitest';
import {
  validate,
  parsePage as parseInternalPage,
  type Page,
  pageListEntry,
} from '../src/internal';
import inlineReport from '../fixtures/contract-valid/inline-report.json';
import queryDashboard from '../fixtures/contract-valid/query-dashboard.json';
import { runValidateCli, type ValidateJsonOutput } from '../src/validate-cli';
import { pageFiles } from '../../../tools/scripts/page-files.mjs';
import { normalizePageDocument, versionPolicy, supportedVersions } from '../src/index';
import { hasLegacyTableCandidateSearch } from '../src/table/candidate-search';
import { supportsNativePreparation, NATIVE_IOC_SCHEMA_MINOR } from '../src/ioc/native-ioc';
import { fileNameErrors } from '../src/validate/file-name';
import { parsePage as __m_parsePage_2 } from '../src/validate';
import { requiredFixture } from './fixtures/required-fixture';

describe('validate', (): void => {
  interface MutableTableTestDocument {
    dataSources: {
      sales: {
        fields: Record<string, unknown>;
        source: {
          query: { body: { dsl_list: Array<{ output_metrics: string[] }> } };
        };
      };
    };
    sections: Array<{
      components: Array<{
        props: {
          columns: Array<{
            field: unknown;
            secondaryField?: unknown;
            emphasis?: string;
            visual?: string;
          }>;
        };
      }>;
    }>;
  }

  function firstMetric(document: typeof inlineReport): {
    label: string;
    valueField: { data: string; field: string; format: string };
  } {
    const row = document.sections[0].components[1].props.rows?.[0];
    if (!row) {
      throw new Error('示例缺少指标行');
    }
    return row;
  }

  describe('v4 data source 与 binding 校验', (): void => {
    it('展示字段绑定允许 format，action 字段引用拒绝 format', (): void => {
      const display = structuredClone(inlineReport);
      Object.assign(firstMetric(display), {
        valueField: {
          data: 'main',
          field: 'gmv',
          format: 'number-grouped',
        },
      });
      expect(validate(display)).toEqual([]);

      const action = structuredClone(queryDashboard);
      Object.assign(action.sections[0].components[0].props.actions[0], {
        field: {
          data: 'main',
          field: 'region',
          format: 'text',
        },
      });
      expect(validate(action)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/actions/0/field/format',
        }),
      );
    });

    it('拒绝旧版本、旧结构化查询和旧字段角色', (): void => {
      for (const version of ['1.0', '2.0', '3.0']) {
        const oldVersion = structuredClone(queryDashboard);
        oldVersion.schemaVersion = version;
        expect(validate(oldVersion)).toContainEqual(
          expect.objectContaining({ path: '/schemaVersion' }),
        );
      }

      const oldQuery = structuredClone(queryDashboard);
      Object.assign(oldQuery.dataSources.sales.source, {
        query: {
          metrics: ['gmv'],
          dimensions: ['region'],
        },
      });
      expect(validate(oldQuery)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: expect.stringContaining('/dataSources/sales/source/query'),
          }),
        ]),
      );

      const oldRole = structuredClone(inlineReport);
      oldRole.dataSources.overview.fields.gmv.role = 'metric';
      expect(validate(oldRole)).toContainEqual(
        expect.objectContaining({
          path: '/dataSources/overview/fields/gmv/role',
        }),
      );
    });

    it('严格校验 source 判别联合、inline 行字段、类型与 nullable', (): void => {
      const sourceUnion = structuredClone(inlineReport);
      Object.assign(sourceUnion.dataSources.overview.source, {
        query: {
          language: 'dqe',
          body: { dsl_list: [{}] },
        },
      });
      expect(validate(sourceUnion)).toContainEqual(
        expect.objectContaining({
          path: '/dataSources/overview/source/query',
        }),
      );

      const document = structuredClone(inlineReport);
      Object.assign(document.dataSources.overview.source, {
        rows: [{ gmv: 'not-number', unexpected: 1 }, {}, { gmv: null }],
      });

      const paths = validate(document).map((error): string => error.path);
      expect(paths).toEqual(
        expect.arrayContaining([
          '/dataSources/overview/source/rows/0/unexpected',
          '/dataSources/overview/source/rows/0/gmv',
          '/dataSources/overview/source/rows/1/gmv',
          '/dataSources/overview/source/rows/2/gmv',
        ]),
      );
    });

    it('命名槽必须存在，字段必须属于该槽且 role 匹配', (): void => {
      const document = structuredClone(inlineReport);
      Object.assign(document.dataSources, {
        compare: {
          fields: {
            previous: {
              type: 'number',
              role: 'measure',
            },
          },
          source: {
            type: 'inline',
            rows: [{ previous: 10 }],
          },
        },
      });
      const card = document.sections[0].components[1];
      if (!card.data) {
        throw new Error('示例缺少指标卡绑定');
      }
      Object.assign(card.data, { compare: 'compare' });
      const changes = [
        {
          label: '较昨日',
          field: {
            data: 'compare',
            field: 'previous',
          },
        },
      ];
      Object.assign(firstMetric(document), { changes });
      expect(validate(document)).toEqual([]);

      changes[0].field = {
        data: 'target',
        field: 'previous',
      };
      expect(validate(document)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/1/props/rows/0/changes/0/field',
        }),
      );

      changes[0].field = {
        data: 'compare',
        field: 'missing',
      };
      expect(validate(document)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/1/props/rows/0/changes/0/field',
        }),
      );
    });

    it('inline 绑定允许 filters 与本地分页，仍拒绝 writeFilter', (): void => {
      const document = structuredClone(queryDashboard);
      Object.assign(document.dataSources, {
        sales: {
          fields: {
            region: {
              type: 'string',
              role: 'dimension',
            },
            gmv: {
              type: 'number',
              role: 'measure',
            },
          },
          source: {
            type: 'inline',
            rows: [{ region: '华东', gmv: 100 }],
          },
        },
      });
      Object.assign(document.sections[0].components[0].props, {
        pagination: {
          mode: 'local',
          pageSize: 20,
        },
      });

      const paths = validate(document).map((error): string => error.path);
      expect(paths).not.toContain('/filters');
      expect(paths).toEqual(expect.arrayContaining(['/sections/0/components/0/props/actions']));
    });

    it('校验内嵌初始行与查询分页完整第一页', (): void => {
      const valid = structuredClone(queryDashboard);
      const initial: { capturedAt: string; rows: unknown[]; totalCount: number } = {
        capturedAt: '2026-08-04T00:00:00+08:00',
        rows: [{ region: '华东', gmv: 42 }],
        totalCount: 1,
      };
      Object.assign(valid.dataSources.sales.source, { initial });
      expect(validate(valid)).toEqual([]);

      const invalidRow = structuredClone(valid);
      const invalidInitial = structuredClone(initial);
      Object.assign(invalidRow.dataSources.sales.source, { initial: invalidInitial });
      invalidInitial.rows = [{ region: 42, gmv: 10 }];
      // 查询标量失配保留原文证据；inline 仍严格。
      expect(validate(invalidRow)).toEqual([]);

      const incompletePage = structuredClone(valid);
      Object.assign(incompletePage.dataSources.sales.source, {
        initial: { ...initial, totalCount: 30 },
      });
      expect(validate(incompletePage)).toContainEqual(
        expect.objectContaining({
          path: '/dataSources/sales/source/initial/rows',
          message: '查询分页的内嵌初始行必须是完整第一页',
        }),
      );
    });

    // 排序与表头筛选在查询分页下由上游执行（ADR-0086），只剩独占判定。
    it('查询分页数据源必须独占，排序与表头筛选不再被拒绝', (): void => {
      const document = structuredClone(queryDashboard);
      Object.assign(document.sections[0].components[0].props.columns[0], { sortable: true });
      expect(validate(document)).toEqual([]);

      const duplicate = structuredClone(document.sections[0].components[0]);
      duplicate.id = 'sales-table-copy';
      document.sections[0].components.push(duplicate);
      expect(validate(document)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: '/sections/0/components/0/data/main',
            message: expect.stringContaining('必须独占页面数据源'),
          }),
        ]),
      );
    });

    it('允许通过列 metadata 强调表格数据单元格', (): void => {
      const document: MutableTableTestDocument = structuredClone(queryDashboard);
      document.sections[0].components[0].props.columns[1].emphasis = 'strong';

      expect(validate(document)).toEqual([]);

      document.sections[0].components[0].props.columns[1].emphasis = 'bold';
      expect(validate(document)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/columns/1/emphasis',
        }),
      );
    });

    it('Table 主字段显式消费 semanticHtml/detail，其他 detail 消费仍失败关闭', (): void => {
      const semanticTable: MutableTableTestDocument = structuredClone(queryDashboard);
      semanticTable.dataSources.sales.fields.reason = {
        queryField: 'reason',
        type: 'semanticHtml',
        role: 'detail',
      };
      semanticTable.dataSources.sales.source.query.body.dsl_list[0].output_metrics.push('reason');
      semanticTable.sections[0].components[0].props.columns.push({
        field: {
          data: 'main',
          field: 'reason',
          format: 'cny-adaptive',
        },
        visual: 'signed',
      });

      expect(validate(semanticTable)).toEqual([]);

      const shorthand: MutableTableTestDocument = structuredClone(semanticTable);
      shorthand.sections[0].components[0].props.columns[2].field = 'reason';
      expect(validate(shorthand)).toEqual([]);

      const secondary: MutableTableTestDocument = structuredClone(semanticTable);
      secondary.sections[0].components[0].props.columns[0].secondaryField = 'reason';
      expect(validate(secondary)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/columns/0/secondaryField',
        }),
      );

      const recordList: MutableTableTestDocument = structuredClone(queryDashboard);
      recordList.dataSources.sales.fields.details = {
        queryField: 'details',
        type: 'recordList',
        role: 'detail',
        items: {
          fields: {
            name: {
              queryField: 'name',
              type: 'string',
              role: 'dimension',
            },
          },
        },
      };
      recordList.dataSources.sales.source.query.body.dsl_list[0].output_metrics.push('details');
      recordList.sections[0].components[0].props.columns.push({ field: 'details' });
      expect(validate(recordList)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/0/props/columns/2/field',
        }),
      );
    });

    it('允许组件布局声明与紧邻前一组件视觉连接', (): void => {
      const document = structuredClone(inlineReport);
      Object.assign(document.sections[0].components[1].layout, { connectPrevious: true });

      expect(validate(document)).toEqual([]);

      Object.assign(document.sections[0].components[1].layout, { connectPrevious: 'yes' });
      expect(validate(document)).toContainEqual(
        expect.objectContaining({
          path: '/sections/0/components/1/layout/connectPrevious',
        }),
      );
    });

    it('additionalProperties:false 覆盖字段、数据源、section、layout、data 与 props', (): void => {
      const document = structuredClone(inlineReport);
      Object.assign(document.dataSources.overview, { unknown: true });
      Object.assign(document.dataSources.overview.fields.gmv, { unknown: true });
      Object.assign(document.sections[0], { unknown: true });
      Object.assign(document.sections[0].components[1].layout, { x: 0 });
      const binding = document.sections[0].components[1].data;
      if (!binding) {
        throw new Error('示例缺少指标卡绑定');
      }
      Object.assign(binding, { other: 'overview' });
      Object.assign(document.sections[0].components[1].props, { unknown: true });

      const paths = validate(document).map((error): string => error.path);
      expect(paths).toEqual(
        expect.arrayContaining([
          '/dataSources/overview/unknown',
          '/dataSources/overview/fields/gmv/unknown',
          '/sections/0/unknown',
          '/sections/0/components/1/layout/x',
          '/sections/0/components/1/data/other',
          '/sections/0/components/1/props/unknown',
        ]),
      );
    });
  });
});

describe('validate-cli', (): void => {
  const REPO_ROOT = resolve(import.meta.dirname, '../../..');
  const SAMPLE_PAGE_PATH = 'pages/capabilities/layout/layout-cards-tabs-and-i18n.json';
  const SAMPLE_PAGE = JSON.parse(
    readFileSync(resolve(REPO_ROOT, SAMPLE_PAGE_PATH), 'utf8'),
  ) as Record<string, unknown>;
  const SAMPLE_PAGE_ID = String(SAMPLE_PAGE.id);
  const SAMPLE_PAGE_FILE = `${SAMPLE_PAGE_ID}.json`;

  interface CapturedRun {
    code: number;
    stdout: string;
    stderr: string;
  }

  function withTempDir(run: (dir: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), 'page-validate-cli-'));
    try {
      run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  function writeTextFile(root: string, relativePath: string, content: string): string {
    const target = join(root, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
    return target;
  }

  function writeJsonFile(root: string, relativePath: string, value: unknown): string {
    return writeTextFile(root, relativePath, JSON.stringify(value));
  }

  function captureRun(argv: string[], cwd?: string): CapturedRun {
    const out: string[] = [];
    const err: string[] = [];
    const code = runValidateCli(argv, {
      cwd,
      stdout: (line): number => out.push(line),
      stderr: (line): number => err.push(line),
    });
    return {
      code,
      stdout: out.join('\n'),
      stderr: err.join('\n'),
    };
  }

  function spawnValidateCli(argv: string[], cwd = REPO_ROOT): SpawnSyncReturns<string> {
    return spawnSync(
      process.execPath,
      ['--import', 'tsx', 'packages/page/src/validate-cli.ts', ...argv],
      { cwd, encoding: 'utf8' },
    );
  }

  function fileStatus(item: ValidateJsonOutput['results'][number]): Array<string | boolean> {
    return [item.file, item.ok];
  }

  describe('validate CLI', (): void => {
    it.each(['empty', 'nested', 'wrong', 'duplicate'] as const)(
      '递归目录场景：%s',
      (kind): void => {
        withTempDir((directory): void => {
          let files: string[];
          if (kind === 'empty') {
            files = [];
          } else if (kind === 'duplicate') {
            files = [SAMPLE_PAGE_FILE, `nested/deep/${SAMPLE_PAGE_FILE}`];
          } else {
            files = [`nested/deep/${SAMPLE_PAGE_FILE}`];
          }
          for (const file of files) {
            writeJsonFile(
              directory,
              file,
              kind === 'wrong' ? { ...SAMPLE_PAGE, id: 'wrong' } : SAMPLE_PAGE,
            );
          }

          const result = spawnValidateCli([directory]);
          expect(result.status, result.stderr).toBe(
            { nested: 0, wrong: 1, empty: 2, duplicate: 2 }[kind],
          );
          const expected = {
            empty: '没有找到页面文档',
            nested: '共 1 个页面文档,1 通过,0 失败',
            wrong: '与 Page.id(wrong)不一致',
            duplicate: `重复页面 ID ${SAMPLE_PAGE_ID}`,
          };
          expect(result.stdout + result.stderr).toContain(expected[kind]);
        });
      },
    );

    it('直接校验裸 Page fixtures', (): void => {
      const result = spawnValidateCli(['packages/page/fixtures/contract-valid']);
      expect(result.status, result.stderr).toBe(0);
      const count = readdirSync(resolve(REPO_ROOT, 'packages/page/fixtures/contract-valid')).filter(
        (file): boolean => file.endsWith('.json'),
      ).length;
      expect(result.stdout).toContain(`共 ${count} 个页面文档,${count} 通过,0 失败`);
    });

    it('无参数默认校验当前工作目录下的 pages/（覆盖全通过与含失败页）', (): void => {
      withTempDir((workspace): void => {
        writeJsonFile(workspace, `pages/${SAMPLE_PAGE_FILE}`, SAMPLE_PAGE);
        const okRun = captureRun([], workspace);
        expect(okRun.code).toBe(0);
        expect(okRun.stdout).toContain(`✓ ${SAMPLE_PAGE_FILE}`);
        expect(okRun.stdout).toContain('共 1 个页面文档,1 通过,0 失败');
        expect(okRun.stderr).toBe('');

        writeJsonFile(workspace, 'pages/nested/broken.json', { id: 'broken' });
        const failRun = captureRun([], workspace);
        expect(failRun.code).toBe(1);
        expect(failRun.stdout).toContain(`✓ ${SAMPLE_PAGE_FILE}`);
        expect(failRun.stderr).toContain('✗ nested/broken.json');
        expect(failRun.stdout).toContain('共 2 个页面文档,1 通过,1 失败');
      });
    });

    it('单文件校验：合法文档、Schema 非法文档、文件名不匹配与非法 JSON 语法', (): void => {
      withTempDir((workspace): void => {
        writeJsonFile(workspace, `valid/${SAMPLE_PAGE_FILE}`, SAMPLE_PAGE);
        writeJsonFile(workspace, 'invalid/bad-schema.json', {
          id: 'bad-schema',
          title: 'Missing fields',
        });
        writeJsonFile(workspace, 'invalid/mismatch.json', SAMPLE_PAGE);
        writeTextFile(workspace, 'invalid/malformed.json', '{ not valid json');

        const validRun = captureRun([`valid/${SAMPLE_PAGE_FILE}`], workspace);
        expect(validRun.code).toBe(0);
        expect(validRun.stdout).toContain(`✓ valid/${SAMPLE_PAGE_FILE}`);
        expect(validRun.stdout).toContain('共 1 个页面文档,1 通过,0 失败');
        expect(validRun.stderr).toBe('');

        const schemaFail = captureRun(['invalid/bad-schema.json'], workspace);
        expect(schemaFail.code).toBe(1);
        expect(schemaFail.stderr).toContain('✗ invalid/bad-schema.json');
        expect(schemaFail.stdout).toContain('共 1 个页面文档,0 通过,1 失败');

        const mismatchFail = captureRun(['invalid/mismatch.json'], workspace);
        expect(mismatchFail.code).toBe(1);
        expect(mismatchFail.stderr).toContain(`与 Page.id(${SAMPLE_PAGE_ID})不一致`);

        const syntaxFail = captureRun(['invalid/malformed.json'], workspace);
        expect(syntaxFail.code).toBe(1);
        expect(syntaxFail.stderr).toContain('[SCHEMA_ERROR] / 不是合法 JSON:');
      });
    });

    it('支持 --json 输出结构与确定性退出码（0 / 1 / 2）', (): void => {
      withTempDir((workspace): void => {
        writeJsonFile(workspace, `ok/${SAMPLE_PAGE_FILE}`, SAMPLE_PAGE);
        writeJsonFile(workspace, 'bad/broken.json', { id: 'broken' });
        writeTextFile(workspace, 'bad/syntax.json', '{invalid');

        const okRun = captureRun(['--json', `ok/${SAMPLE_PAGE_FILE}`], workspace);
        expect(okRun.code).toBe(0);
        expect(okRun.stderr).toBe('');
        const okPayload = JSON.parse(okRun.stdout) as ValidateJsonOutput;
        expect(okPayload).toEqual({
          ok: true,
          checkedCount: 1,
          failedCount: 0,
          results: [
            {
              file: `ok/${SAMPLE_PAGE_FILE}`,
              ok: true,
              errors: [],
            },
          ],
        });

        const mixedRun = captureRun(
          [`ok/${SAMPLE_PAGE_FILE}`, 'bad/broken.json', 'bad/syntax.json', '--json'],
          workspace,
        );
        expect(mixedRun.code).toBe(1);
        expect(mixedRun.stderr).toBe('');
        const mixedPayload = JSON.parse(mixedRun.stdout) as ValidateJsonOutput;
        expect(mixedPayload.ok).toBe(false);
        expect(mixedPayload.checkedCount).toBe(3);
        expect(mixedPayload.failedCount).toBe(2);
        expect(mixedPayload.results.map(fileStatus)).toEqual([
          [`ok/${SAMPLE_PAGE_FILE}`, true],
          ['bad/broken.json', false],
          ['bad/syntax.json', false],
        ]);
        const syntaxError = mixedPayload.results[2]?.errors[0];
        expect(Object.keys(syntaxError ?? {})).toEqual(['type', 'path', 'message']);
        expect(syntaxError?.type).toBe('SCHEMA_ERROR');
        expect(syntaxError?.path).toBe('/');
        expect(syntaxError?.message).toContain('不是合法 JSON:');

        const cliErrorRun = captureRun(['--json', 'missing.json'], workspace);
        expect(cliErrorRun.code).toBe(2);
        expect(cliErrorRun.stdout).toBe('');
        expect(cliErrorRun.stderr).toContain('路径不存在');
      });
    });

    it('真实子进程支持单文件与 --json 输出', (): void => {
      const result = spawnValidateCli(['--json', SAMPLE_PAGE_PATH]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toBe('');
      const payload = JSON.parse(result.stdout) as ValidateJsonOutput;
      expect(payload).toEqual({
        ok: true,
        checkedCount: 1,
        failedCount: 0,
        results: [
          {
            file: SAMPLE_PAGE_PATH,
            ok: true,
            errors: [],
          },
        ],
      });
    });

    it('参数与目标调用错误统一返回退出码 2', (): void => {
      withTempDir((workspace): void => {
        writeTextFile(workspace, 'notes.txt', 'plain text');

        const missingPath = captureRun(['does-not-exist.json'], workspace);
        expect(missingPath.code).toBe(2);
        expect(missingPath.stdout).toBe('');
        expect(missingPath.stderr).toContain('路径不存在');

        const unknownFlag = captureRun(['--unknown'], workspace);
        expect(unknownFlag.code).toBe(2);
        expect(unknownFlag.stdout).toBe('');
        expect(unknownFlag.stderr).toContain('未知参数:--unknown');

        const shortFlag = captureRun(['-x'], workspace);
        expect(shortFlag.code).toBe(2);
        expect(shortFlag.stderr).toContain('未知参数:-x');

        const nonJsonFile = captureRun(['notes.txt'], workspace);
        expect(nonJsonFile.code).toBe(2);
        expect(nonJsonFile.stdout).toBe('');
        expect(nonJsonFile.stderr).toContain('仅支持 .json 页面文档');
      });
    });
  });
});

describe('page-document', (): void => {
  type GroupedInput = RawPageFixture<
    {
      current: {
        fields: { dimensions: { region: { queryField: string; type: string } }; measures: object };
        source: object;
      };
    },
    {
      id: string;
      components: Array<{
        id: string;
        type: string;
        layout: object;
        data: { main: string };
        props: { columns: Array<{ field: string; title: string }> };
      }>;
    }
  >;
  function groupedPage(): GroupedInput {
    const query = {
      language: 'dqe',
      body: {
        dsl_list: [
          {
            output_dims: ['区域'],
            output_metrics: ['销售额'],
            filter: { dims: [], metrics: [] },
            order: {},
          },
        ],
      },
    } as const;

    return {
      schemaVersion: '6.5',
      id: 'grouped-page',
      dataSources: {
        current: {
          fields: {
            dimensions: {
              region: { queryField: '区域', type: 'string' },
            },
            measures: {
              revenue: {
                queryField: '销售额',
                type: 'number',
                defaultFormat: 'number-grouped',
              },
            },
          },
          source: { type: 'query', query },
        },
      },
      sections: [
        {
          id: 'overview',
          components: [
            {
              id: 'current-table',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'current' },
              props: {
                columns: [
                  { field: 'region', title: '区域' },
                  { field: 'revenue', title: '销售额' },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  describe('query 页面数据源的局部显式字段分组', (): void => {
    it.each(['__proto__', 'toString', 'constructor'])(
      '未声明的 %s 和普通缺失字段分别报错',
      (id): void => {
        const document = groupedPage();
        const { columns } = document.sections[0].components[0].props;
        columns[0].field = id;
        columns[1].field = 'missing';
        expect(validate(document)).toEqual(
          [id, 'missing'].map((field, index): { type: string; path: string; message: string } => ({
            type: 'SCHEMA_ERROR',
            path: `/sections/0/components/0/props/columns/${index}/field`,
            message: `字段 ${field} 不在数据槽 main 的数据源 current 中`,
          })),
        );
      },
    );

    it('constructor 作为数据源标识时保留声明，缺失时保留两个字段诊断', (): void => {
      const document = groupedPage();
      document.sections[0].components[0].data.main = 'constructor';
      expect(validate(document)).toEqual([
        {
          type: 'SCHEMA_ERROR',
          path: '/sections/0/components/0/data/main',
          message: '数据槽 main 引用了未知数据源:constructor',
        },
        ...[0, 1].map((index): { type: string; path: string; message: string } => ({
          type: 'SCHEMA_ERROR',
          path: `/sections/0/components/0/props/columns/${index}/field`,
          message: '字段绑定的数据槽 main 指向未知数据源:constructor',
        })),
      ]);
      expect(
        validate({ ...document, dataSources: { constructor: document.dataSources.current } }),
      ).toEqual([]);
    });

    it.each(['__proto__', 'toString', 'constructor'])(
      '保留分组字段 %s 的声明和初始值',
      (id): void => {
        const document = groupedPage();
        const data = document.dataSources.current;
        document.sections[0].components[0].props.columns[0].field = id;
        const parsed = parseInternalPage({
          ...document,
          dataSources: {
            current: {
              fields: {
                dimensions: { [id]: data.fields.dimensions.region },
                measures: data.fields.measures,
              },
              source: {
                ...data.source,
                initial: {
                  capturedAt: '2026-08-05T15:32:01+08:00',
                  rows: [{ 区域: '华东', 销售额: 18 }],
                },
              },
            },
          },
        });
        if (!parsed.ok) {
          throw new Error(JSON.stringify(parsed.errors));
        }
        const { fields, source } = parsed.page.dataSources.current;
        expect(Object.hasOwn(fields, id)).toBe(true);
        expect(Object.getPrototypeOf(fields)).toBe(Object.prototype);
        expect(Object.getPrototypeOf(parsed.page.dataSources)).toBe(Object.prototype);
        expect(source.type === 'query' && source.initial?.rows).toStrictEqual([
          { [id]: '华东', revenue: 18 },
        ]);
      },
    );

    it('把 DQE 原始内嵌初始行归一化为稳定页面字段，不修改原文档', (): void => {
      const document = groupedPage() as ReturnType<typeof groupedPage> & {
        dataSources: { current: { source: { initial?: unknown } } };
      };
      document.dataSources.current.source.initial = {
        capturedAt: '2026-08-05T15:32:01+08:00',
        rows: [{ 区域: '华东', 销售额: 128600 }],
        totalCount: 1,
      };
      const before = structuredClone(document);

      const parsed = parseInternalPage(document);

      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.errors, null, 2));
      }
      expect(document).toEqual(before);
      const source = parsed.page.dataSources.current?.source;
      expect(source?.type).toBe('query');
      if (source?.type !== 'query') {
        throw new Error('测试数据源必须为 query');
      }
      expect(source.initial).toEqual({
        capturedAt: '2026-08-05T15:32:01+08:00',
        rows: [{ region: '华东', revenue: 128600 }],
        totalCount: 1,
      });
    });

    it('在页面模块的解析接缝补全字段角色，不修改原文档', (): void => {
      const document = groupedPage();
      const before = structuredClone(document);
      const parsed = parseInternalPage(document);

      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.errors, null, 2));
      }
      expect(document).toEqual(before);
      expect(parsed.page.dataSources.current?.fields).toEqual({
        region: {
          queryField: '区域',
          type: 'string',
          role: 'dimension',
        },
        revenue: {
          queryField: '销售额',
          type: 'number',
          role: 'measure',
          defaultFormat: 'number-grouped',
        },
      });
    });

    it('可以解析响应式宿主传入的 Proxy 文档', (): void => {
      const document = groupedPage();
      const proxied = new Proxy(document, {});
      const parsed = parseInternalPage(proxied);

      expect(parsed.ok).toBe(true);
      expect(document.dataSources.current.fields.dimensions.region).toEqual({
        queryField: '区域',
        type: 'string',
      });
    });

    it('拒绝依赖隐式默认值的字段声明', (): void => {
      const document = groupedPage();
      delete (document.dataSources.current.fields.dimensions.region as { type?: string }).type;

      expect(validate(document)).toContainEqual(
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/dataSources/current/fields/dimensions/region/type',
          message: '缺少必填字段 type',
          code: 'MISSING_REQUIRED_FIELD',
        }),
      );
    });

    it('拒绝在 dimensions 和 measures 中重复声明页面字段', (): void => {
      const document = groupedPage() as ReturnType<typeof groupedPage> & {
        dataSources: { current: { fields: { measures: Record<string, unknown> } } };
      };
      document.dataSources.current.fields.measures.region = {
        queryField: '区域',
        type: 'string',
      };

      expect(validate(document)).toContainEqual({
        type: 'SCHEMA_ERROR',
        path: '/dataSources/current/fields/measures/region',
        message: '页面字段重复声明:region',
      });
    });

    it('拒绝使用 definitions 增加间接层', (): void => {
      const document = groupedPage() as ReturnType<typeof groupedPage> & {
        definitions?: Record<string, unknown>;
      };
      document.definitions = {
        fieldDefaults: { dimensions: { type: 'string' } },
      };

      expect(validate(document)).toContainEqual(
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/definitions',
          message: '存在未定义字段 definitions(拼写错误?)',
          code: 'UNKNOWN_FIELD',
        }),
      );
    });
  });
});

describe('page-list-entry', (): void => {
  function page(): Page {
    return {
      schemaVersion: '6.5',
      id: 'inventory-overview',
      meta: { description: '库存经营看板' },
      dataSources: {},
      sections: [
        {
          id: 'overview',
          components: [
            {
              id: 'header',
              type: 'reportHeader',
              layout: { span: 12 },
              props: { title: '库存概览' },
            },
          ],
        },
      ],
    };
  }

  describe('页面列表条目', (): void => {
    it('meta title 优先于报告页头标题', (): void => {
      const document = page();
      document.meta = {
        ...document.meta,
        title: '全球/区域作战地图',
      };

      expect(pageListEntry(document)).toEqual({
        id: 'inventory-overview',
        title: '全球/区域作战地图',
        description: '库存经营看板',
      });
    });

    it('meta title 缺席时从报告页头派生列表标题和说明', (): void => {
      expect(pageListEntry(page())).toEqual({
        id: 'inventory-overview',
        title: '库存概览',
        description: '库存经营看板',
      });
    });

    it('没有报告页头时使用页面 id 作为标题', (): void => {
      const document = page();
      document.sections[0].components = [];

      expect(pageListEntry(document)).toEqual({
        id: 'inventory-overview',
        title: 'inventory-overview',
        description: '库存经营看板',
      });
    });
  });
});

describe('canonical-writers', (): void => {
  function checkCanonicalFile(directory: string, name: string): void {
    const raw: RawPageFixture = JSON.parse(readFileSync(join(directory, name), 'utf8'));
    const normalized = normalizePageDocument(raw);
    expect(normalized.ok, name).toBe(true);
    if (name.startsWith('legacy-layout-')) {
      expect(raw.schemaVersion).toBe('6.5');
      expect(raw).toHaveProperty('layoutForm');
      return;
    }
    expect(supportedVersions(), name).toContain(raw.schemaVersion);
    expect(raw, name).not.toHaveProperty('layoutForm');
    if (!normalized.ok) {
      return;
    }
    // This author scenario deliberately exercises tolerant reading; writing drops invalid scales.
    if (basename(name) === 'report-export-scale-fallback.json') {
      expect(normalizePageDocument(normalized.document)).toEqual(normalized);
      return;
    }
    const legacyDefault =
      raw.layout === 'dashboard' &&
      !raw.iocHeader &&
      raw.dashboardToolbar === undefined &&
      Number(raw.schemaVersion.split('.')[1]) < 81;
    let current: string;
    if (supportsNativePreparation(raw)) {
      if (Number(raw.schemaVersion.split('.')[1]) < 124) {
        current = '6.123';
      } else if (Number(raw.schemaVersion.split('.')[1]) < 125) {
        current = '6.124';
      } else {
        current = versionPolicy.current;
      }
    } else {
      current = `6.${NATIVE_IOC_SCHEMA_MINOR - 1}`;
    }
    let outputVersion: string;
    if (['6.5', '6.13', '6.14'].includes(raw.schemaVersion)) {
      outputVersion = raw.schemaVersion;
    } else if (legacyDefault) {
      outputVersion = '6.80';
    } else if (hasLegacyTableCandidateSearch(raw)) {
      outputVersion = '6.111';
    } else {
      outputVersion = current;
    }
    expect(normalized.document, name).toEqual({ ...raw, schemaVersion: outputVersion });
  }

  it('当前页面与样例使用受支持版本/layout，旧兼容夹具明确隔离', (): void => {
    for (const directory of ['pages', 'packages/page/fixtures/contract-valid']) {
      for (const name of pageFiles(directory)) {
        checkCanonicalFile(directory, name);
      }
    }
  });

  it('黄金矩阵保留原始旧输入，包括缺省和双字段', (): void => {
    const matrix: { cases: Array<{ input: RawPageFixture; expected: unknown }> } = JSON.parse(
      readFileSync('contracts/metriccanvas/page/conformance/layout-compatibility.json', 'utf8'),
    );
    expect(matrix.cases).toHaveLength(80);
    for (const item of matrix.cases) {
      expect(normalizePageDocument(item.input)).toEqual(item.expected);
    }
    const legacy = matrix.cases.filter(
      (item: { input: { schemaVersion: string } }): boolean => item.input.schemaVersion === '6.0',
    );
    expect(legacy).toHaveLength(8);
    expect(legacy[0].input).not.toHaveProperty('layout');
    expect(legacy[0].input).not.toHaveProperty('layoutForm');
    expect(legacy[2].input).toMatchObject({ layoutForm: 'dashboard' });
    expect(legacy[2].input).not.toHaveProperty('layout');
  });

  it.each(['6.123', '6.124'])(
    'layout normalization preserves the confirmation boundary for %s',
    (schemaVersion): void => {
      const fixture: RawPageFixture = JSON.parse(
        readFileSync(
          'packages/page/fixtures/contract-valid/filter-source-query-pagination.json',
          'utf8',
        ),
      );
      const result = normalizePageDocument({ ...fixture, schemaVersion });
      expect(result).toMatchObject({ ok: true, document: { schemaVersion } });
      if (result.ok) {
        expect(normalizePageDocument(result.document)).toEqual(result);
      }
    },
  );
});

describe('file-name', (): void => {
  describe('fileNameErrors:页面文件名与 Page.id 一致(切片1 评审遗留)', (): void => {
    it('文件名(去扩展名)与 id 一致时无错误', (): void => {
      expect(fileNameErrors('demo.json', { id: 'demo' })).toEqual([]);
    });

    it('文件名与 id 不一致时报 SCHEMA_ERROR,定位到 /id', (): void => {
      const errors = fileNameErrors('demo.json', { id: 'other-page' });
      expect(errors).toEqual([expect.objectContaining({ type: 'SCHEMA_ERROR', path: '/id' })]);
      expect(errors[0].message).toContain('demo');
      expect(errors[0].message).toContain('other-page');
    });

    it('文档没有字符串 id 时不重复报错(缺 id 由结构校验负责)', (): void => {
      expect(fileNameErrors('demo.json', {})).toEqual([]);
      expect(fileNameErrors('demo.json', null)).toEqual([]);
    });
  });
});

describe('visibility-contract', (): void => {
  const parsePage = __m_parsePage_2;
  type VisibilityPage = RawPageFixture<
    Record<string, unknown>,
    {
      visibleWhen?: unknown;
      components: Array<
        ProjectionEntry & { data: { main: string }; props: { action: { writeFilter: string } } }
      >;
    }
  >;
  const input = (): VisibilityPage =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/page-visibility-region-linkage.json', import.meta.url),
        'utf8',
      ),
    );
  it('accepts the actual feature page and preserves conditional text parts', (): void => {
    const parsed = parsePage(input());
    expect(parsed.ok, JSON.stringify(parsed.errors)).toBe(true);
    if (parsed.ok) {
      expect(
        parsed.page.sections[3]?.components.find((c): boolean => c.type === 'text')?.props,
      ).toHaveProperty('parts');
    }
  });
  it.each(['5.4', '6.33'])('rejects new conditional capability under %s', (version): void => {
    const page = input();
    page.schemaVersion = version;
    const result = parsePage(page);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e): boolean => e.path.endsWith('visibleWhen'))).toBe(true);
  });
  it('rejects row context outside a row and rejects incorrect level names', (): void => {
    const page = input();
    page.sections[1].visibleWhen = { row: 'kind', op: 'eq', value: 'department' };
    expect(parsePage(page).errors.some((e): boolean => e.path.endsWith('visibleWhen'))).toBe(true);
    page.sections[1].visibleWhen = {
      filter: 'organization',
      part: 'level',
      op: 'eq',
      value: 'unknown',
    };
    expect(parsePage(page).errors.some((e): boolean => e.message.includes('层级'))).toBe(true);
  });
  it('rejects inline constant filter actions without any consumer', (): void => {
    const page = input();
    page.sections[0].components[0].props.action.writeFilter = 'missing';
    expect(parsePage(page).errors.some((e): boolean => e.path.endsWith('writeFilter'))).toBe(true);
  });

  it('returns diagnostics for dangling data sources rather than throwing during policy traversal', (): void => {
    const page = input();
    page.sections[1].components[0].data.main = 'missing';
    expect((): PageParseResult => parsePage(page)).not.toThrow();
    expect(parsePage(page).ok).toBe(false);
  });

  interface ProjectionEntry {
    id: string;
    props: Record<string, unknown>;
  }

  function projectedTable(page: {
    sections: Array<{ components: ProjectionEntry[] }>;
  }): ProjectionEntry {
    return requiredFixture(
      page.sections
        .flatMap((section): ProjectionEntry[] => section.components)
        .find((component): boolean => component.id === 'projected-table'),
      'projected-table',
    );
  }

  it('requires a stable key for row-dependent entries even without a row projection', (): void => {
    const page = input();
    const table = projectedTable(page);
    delete table.props.rowVisibleWhen;
    delete table.props.rowKey;
    expect(parsePage(page).errors.some((error): boolean => error.path.endsWith('rowKey'))).toBe(
      true,
    );
  });

  it('rejects a conditional row identity that is not a declared scalar dimension', (): void => {
    const page = input();
    const table = projectedTable(page);
    table.props.rowKey = 'missing';
    expect(parsePage(page).errors.some((error): boolean => error.path.endsWith('rowKey'))).toBe(
      true,
    );
  });

  it('rejects row projection on a remote query window', (): void => {
    const page: RawComponentPage<Record<string, unknown>> = JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/query-dashboard.json', import.meta.url),
        'utf8',
      ),
    );
    page.schemaVersion = '6.35';
    const table = page.sections[0].components[0];
    table.props.rowKey = 'region';
    table.props.rowVisibleWhen = { row: 'region', op: 'eq', value: '华东' };
    expect(
      parsePage(page).errors.some(
        (error): boolean =>
          error.path.endsWith('rowVisibleWhen') && error.message.includes('完整本地'),
      ),
    ).toBe(true);
  });
});

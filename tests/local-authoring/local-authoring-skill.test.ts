import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requiredFixture } from '../fixtures/required-fixture';
import { pageFilesById } from '../../tools/scripts/page-files.mjs';
import { parsePage } from '../../packages/page/src/validate';
import { fileNameErrors } from '../../packages/page/src/validate/file-name';
import { versionPolicy } from '../../packages/page/src/version';
import { validateReferenceLinks } from '../../tools/scripts/page-reference';
import {
  pagePattern,
  pagePatternSources,
} from '../../tools/scripts/local-authoring/local-authoring-patterns';
import { flattenPageComponents } from '../../packages/page/src/components/component-walk';
import { referenceProjection } from '../../tools/scripts/local-authoring/local-authoring-projection';

interface SummaryExample {
  id: string;
  schemaVersion: string;
  sections: Array<{
    components: Array<{
      type: string;
      props: {
        title?: string | object;
        relatedDataSources?: string[];
        relatedDataSource?: string[];
        body?: string;
        mode?: string;
      };
    }>;
  }>;
}
interface InlineExample {
  id: string;
  layout?: string;
  layoutForm?: string;
  sections: Array<{ components: Array<{ id: string }> }>;
}
interface KnowledgeManifest {
  schemaVersion: string;
  files: Array<{ file: string; sha256: string }>;
}
interface ReferenceWitness {
  file?: string;
  negativeWitness?: { file: string };
}
interface ReferenceIndex {
  schemaVersion: string;
  modules: Record<string, object>;
  exampleCoverage: ReferenceWitness[];
  branchCoverage: ReferenceWitness[];
}
interface ValidationReceipt {
  ok: boolean;
  errors: Array<{ type: string; path: string; message: string }>;
}
interface NumericRow {
  容错样例?: string | null | { invalid: boolean };
  容错数值?: number | { invalid: boolean };
  容错明细: Array<{ 明细数值: number | number[] }>;
}
interface SearchExample {
  schemaVersion: string;
  dashboardToolbar?: string;
  sections: Array<{
    components: Array<{
      props: {
        columns: Array<{ title: string; filterable?: { mode: string; showSearch?: boolean } }>;
      };
    }>;
  }>;
}

interface FirstComponent<T> {
  sections: { 0: { components: { 0: { props: T } } } };
}
type AbsoluteLimitPage = FirstComponent<{
  columns: { 2: { children: Array<{ absoluteDisplayLimit: number }> } };
}> & { id: string };

interface ContractVector {
  prefix: string;
  name: string;
  value: { id?: string; input?: { id?: string } };
}

async function readContractVectors(prefix: string): Promise<ContractVector[]> {
  const names = (await readdir(prefix)).filter((name): boolean => name.endsWith('.json'));
  return Promise.all(
    names.map(async (name): Promise<ContractVector> => ({
      prefix,
      name,
      value: JSON.parse(await readFile(path.join(prefix, name), 'utf8')),
    })),
  );
}

describe('local-authoring-skill', (): void => {
  const skillSource = 'metriccanvas-authoring/skill/metriccanvas-local-authoring';
  const isolated = mkdtempSync(path.join(tmpdir(), 'metriccanvas-local-skill-'));
  const folder = path.join(isolated, 'skill');
  const script = path.join(folder, 'scripts/cli.mjs');
  const files = new Map<string, string>();
  const snapshotFolders = new Set<string>();
  beforeAll(async (): Promise<void> => {
    await cp(skillSource, folder, { recursive: true });
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) {
        const absolute = path.join(entry.parentPath, entry.name);
        files.set(
          path.relative(folder, absolute).split(path.sep).join('/'),
          await readFile(absolute, 'utf8'),
        );
      }
    }
  });
  afterAll(async (): Promise<void> => {
    await rm(isolated, { recursive: true, force: true });
    await Promise.all(
      [...snapshotFolders].map((directory): Promise<void> => rm(directory, { recursive: true, force: true })),
    );
  });
  const run = (args: string[]): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, [script, 'validate', ...args], {
      cwd: isolated,
      encoding: 'utf8',
      timeout: 10_000,
      env: { PATH: process.env.PATH },
    });
  const snapshot = (args: string[]): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, [script, 'snapshot', ...args], {
      cwd: isolated,
      encoding: 'utf8',
      timeout: 10_000,
    });
  function captureSnapshot(args: string[]): { folder: string; file: string; sha256: string } {
    const result = snapshot(args);
    expect(result.status, result.stderr).toBe(0);
    const receipt: { folder: string; file: string; sha256: string } = JSON.parse(result.stdout);
    snapshotFolders.add(receipt.folder);
    return receipt;
  }

  describe('独立本地创作 Skill', (): void => {
    it('仓外使用复数正式声明，并保留 6.52 单数旧拼写的读取与版本约束', async (): Promise<void> => {
      const page: SummaryExample = JSON.parse(
        requiredFixture(
          files.get('references/page-metadata/examples/report-ai-summary.json'),
          'report-ai-summary.json',
        ),
      );
      const target = path.join(await mkdtemp(path.join(isolated, 'summary-')), `${page.id}.json`);
      await writeFile(target, JSON.stringify(page));
      expect(run([target]).status).toBe(0);
      const props = page.sections[3].components[0].props;
      expect(props.relatedDataSources).toEqual(['comparison']);
      delete props.relatedDataSources;
      props.relatedDataSource = ['comparison'];
      for (const section of page.sections) {
        for (const component of section.components) {
          if (component.type === 'aiSummary' && component.props.body) {
            component.props.mode = 'provided';
          }
        }
      }
      page.schemaVersion = '6.52';
      await writeFile(target, JSON.stringify(page));
      expect(run([target]).status).toBe(0);
      page.schemaVersion = '6.51';
      await writeFile(target, JSON.stringify(page));
      const old = run([target]);
      expect(old.status).toBe(1);
      expect(JSON.parse(old.stdout).errors).toContainEqual(
        expect.objectContaining({ message: expect.stringContaining('6.52') }),
      );
    });
    it('仓外安装能校验区域摘要与顶部位置，不依赖仓库源码', async (): Promise<void> => {
      const page: {
        id: string;
        sections: { 3: { components: { 0: { props: { components: object[] } } } } };
      } = JSON.parse(
        requiredFixture(
          files.get('references/page-metadata/examples/report-ai-summary-regions.json'),
          'report-ai-summary-regions.json',
        ),
      );
      const target = path.join(await mkdtemp(path.join(isolated, 'regions-')), `${page.id}.json`);
      await writeFile(target, JSON.stringify(page));
      expect(run(['--expected-layout', 'report', target]).status).toBe(0);
      const children = page.sections[3].components[0].props.components;
      children.reverse();
      await writeFile(target, JSON.stringify(page));
      const invalid = run([target]);
      expect(invalid.status).toBe(1);
      expect(JSON.parse(invalid.stdout).errors).toContainEqual(
        expect.objectContaining({
          path: '/sections/3/components/0/props/components/2',
          message: expect.stringContaining('区域内容顶部'),
        }),
      );
    });
    it.each([
      ['report', 'report', 0],
      ['dashboard', 'dashboard', 0],
      ['report', 'dashboard', 1],
      [undefined, 'dashboard', 1],
      [undefined, 'report', 0],
    ] as const)(
      '仓外按确认形态核对：文档 %s，确认 %s',
      async (layout, expected, status): Promise<void> => {
        const page: InlineExample = JSON.parse(
          requiredFixture(
            files.get('references/page-metadata/examples/inline-report.json'),
            'inline-report.json',
          ),
        );
        delete page.layoutForm;
        if (layout) {
          page.layout = layout;
        } else {
          delete page.layout;
        }
        const target = path.join(await mkdtemp(path.join(isolated, 'layout-')), `${page.id}.json`);
        await writeFile(target, JSON.stringify(page));
        // The same document is a legal Page; failure must come from the user's expected form.
        expect(parsePage(page).ok).toBe(true);
        const result = run(['--expected-layout', expected, target]);
        expect(result.status, result.stderr).toBe(status);
        const receipt: ValidationReceipt = JSON.parse(result.stdout);
        if (status !== 0) {
          expect(receipt.errors).toEqual([
            {
              type: 'SCHEMA_ERROR',
              path: '/layout',
              message: '布局形态与本次确认不一致：预期 dashboard，实际 report',
            },
          ]);
        } else {
          expect(receipt.errors).toEqual([]);
        }
      },
    );

    it('拒绝未知或缺失的确认形态参数', (): void => {
      expect(run(['--expected-layout', 'unknown', 'page.json']).status).toBe(2);
      expect(run(['--expected-layout']).status).toBe(2);
    });

    it('仓外安装递归校验嵌套目录，并拒绝跨目录同名页面', async (): Promise<void> => {
      const directory = await mkdtemp(path.join(isolated, 'nested-pages-'));
      const document: InlineExample = JSON.parse(
        requiredFixture(
          files.get('references/page-metadata/examples/inline-report.json'),
          'inline-report.json',
        ),
      );
      await mkdir(path.join(directory, 'business/report'), { recursive: true });
      await writeFile(
        path.join(directory, 'business/report', `${document.id}.json`),
        JSON.stringify(document),
      );
      const result = run([directory]);
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout).ok).toBe(true);
      await writeFile(path.join(directory, `${document.id}.json`), JSON.stringify(document));
      const duplicate = run([directory]);
      expect(duplicate.status).toBe(2);
      expect(duplicate.stderr).toContain(`重复页面 ID ${document.id}`);
    });

    it('成型页面范式覆盖真实布局和全部嵌套组件，且仓外知识仅保留结构', async (): Promise<void> => {
      for (const source of pagePatternSources) {
        const content = await readFile(requiredFixture(pageFilesById('pages').get(source.pageId), source.pageId), 'utf8');
        const parsed = parsePage(JSON.parse(content));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) {
          continue;
        }
        const pattern: {
          source: { pageId: string };
          layout: string;
          sections: Array<{ columnTracks?: number[] }>;
        } = JSON.parse(
          requiredFixture(files.get(`references/page-patterns/${source.id}.json`), 'files entry'),
        );
        expect(pattern.source).toEqual({
          pageId: source.pageId,
          sha256: createHash('sha256').update(content).digest('hex'),
        });
        expect(pattern.layout).toBe(source.layout);
        expect(
          pattern.sections.map((section: { columnTracks?: number[] }): number[] | undefined => section.columnTracks),
        ).toEqual(parsed.page.sections.map((section): number[] | undefined => section.columnTracks));
        // Generic object traversal is independent of the projection's container dispatch.
        const types: string[] = [];
        const visit = (value: unknown): void => {
          if (Array.isArray(value)) {
            value.forEach(visit);
            return;
          }
          if (value && typeof value === 'object') {
            for (const [key, item] of Object.entries(value)) {
              expect([
                'rows',
                'query',
                'dataSources',
                'data',
                'href',
                'queryField',
                'title',
                'label',
              ]).not.toContain(key);
              if (key === 'type' && typeof item === 'string') {
                types.push(item);
              } else {
                visit(item);
              }
            }
          }
        };
        visit(pattern.sections);
        expect(types).toEqual(
          flattenPageComponents(parsed.page).map((component): typeof component.type => component.type),
        );
      }
      const detail: {
        legacyHeader?: string;
        layout: string;
        sections: Array<{ components: Array<{ type: string; variant?: string }> }>;
      } = JSON.parse(
        requiredFixture(
          files.get('references/page-patterns/dashboard-detail.json'),
          'dashboard-detail.json',
        ),
      );
      expect(detail.legacyHeader).toBe('content');
      for (const id of ['dashboard-map', 'dashboard-analysis', 'dashboard-list']) {
        const example: {
          iocHeader?: { hasIdentity: boolean; presentation: object };
          dashboardToolbar?: object;
        } = JSON.parse(
          requiredFixture(files.get(`references/page-patterns/${id}.json`), 'files entry'),
        );
        expect(example.iocHeader).toMatchObject({
          hasIdentity: true,
          presentation: { layout: 'inline', collapse: 'overflow' },
        });
        expect(example.dashboardToolbar).toBeUndefined();
      }
      expect(detail.sections[0].components[0]).toMatchObject({
        type: 'reportHeader',
        variant: 'projectDetail',
      });
      expect(detail.layout).toBe('dashboard');
    });

    it('范式生成拒绝形态漂移、损坏页面与身份错配，且不复制自由文本', async (): Promise<void> => {
      const source = pagePatternSources[5];
      const page: {
        id: string;
        layout: string;
        sections?: FirstComponent<{ title: string }>['sections'];
      } = JSON.parse(
        await readFile(
          requiredFixture(pageFilesById('pages').get(source.pageId), source.pageId),
          'utf8',
        ),
      );
      requiredFixture(page.sections, 'pattern sections')[0].components[0].props.title =
        'PRIVATE-CONTENT-MUST-STAY-IN-SOURCE';
      expect(JSON.stringify(pagePattern(source, JSON.stringify(page)))).not.toContain(
        'PRIVATE-CONTENT',
      );
      page.layout = 'dashboard';
      expect((): ReturnType<typeof pagePattern> => pagePattern(source, JSON.stringify(page))).toThrow('identity/layout changed');
      page.layout = 'report';
      page.id = 'another-page';
      expect((): ReturnType<typeof pagePattern> => pagePattern(source, JSON.stringify(page))).toThrow('identity/layout changed');
      delete page.sections;
      expect((): ReturnType<typeof pagePattern> => pagePattern(source, JSON.stringify(page))).toThrow('Invalid pattern source');
    });

    it.each([
      { kind: '原始页面', expected: 0 },
      { kind: '数值归一化', expected: 0 },
      { kind: '空标量', expected: 0 },
      { kind: '结构错误', expected: 1 },
      { kind: '缺少数值字段', expected: 0 },
      { kind: '缺少维度字段', expected: 1 },
    ])('查询标量仓外校验：$kind', async ({ kind, expected }): Promise<void> => {
      const sourcePage = files.get(
        'references/page-metadata/examples/query-numeric-tolerance.json',
      );
      expect(sourcePage).toBeDefined();
      const page: {
        id: string;
        dataSources: { samples: { source: { initial: { rows: { 0: NumericRow } } } } };
      } = JSON.parse(requiredFixture(sourcePage, 'sourcePage'));
      const target = path.join(await mkdtemp(path.join(isolated, 'scalar-')), `${page.id}.json`);
      const row = page.dataSources.samples.source.initial.rows[0];
      if (kind !== '原始页面') {
        row.容错数值 = { invalid: true };
        row.容错明细[0].明细数值 = [1, 2];
      }
      if (kind === '空标量') {
        row.容错样例 = null;
      }
      if (kind === '结构错误') {
        row.容错样例 = { invalid: true };
      }
      if (kind === '缺少数值字段') {
        delete row.容错数值;
      }
      if (kind === '缺少维度字段') {
        delete row.容错样例;
      }
      await writeFile(target, JSON.stringify(page));
      expect(run([target]).status).toBe(expected);
    });

    it('仓外支持独立置顶槽，并拒绝将明细主槽作为汇总', async (): Promise<void> => {
      const page: FirstComponent<{ pinnedTop: { data: string } }> & { id: string } = JSON.parse(
        requiredFixture(
          files.get('references/page-metadata/examples/table-pinned-summary-page.json'),
          'table-pinned-summary-page.json',
        ),
      );
      const target = path.join(isolated, `${page.id}.json`);
      await writeFile(target, JSON.stringify(page));
      expect(run(['--expected-layout', 'dashboard', target]).status).toBe(0);
      page.sections[0].components[0].props.pinnedTop.data = 'main';
      await writeFile(target, JSON.stringify(page));
      expect(run([target]).status).toBe(1);
    });

    // Three cold CLI processes, each still bounded by run()'s 10s deadline.
    it('仓外支持 output_dims 现成计数作为度量，并拒绝旧版本及维度系列', async (): Promise<void> => {
      const document: FirstComponent<{ series: Array<{ field: string }> }> & {
        id: string;
        schemaVersion: string;
      } = JSON.parse(
        requiredFixture(
          files.get('references/page-metadata/examples/stored-count-measures.json'),
          'stored-count-measures.json',
        ),
      );
      const target = path.join(isolated, `${document.id}.json`);
      await writeFile(target, JSON.stringify(document));
      expect(run(['--expected-layout', 'dashboard', target]).status).toBe(0);
      document.schemaVersion = '6.55';
      await writeFile(target, JSON.stringify(document));
      const old = run([target]);
      expect(old.status).toBe(1);
      expect(old.stdout).toContain('由 6.56 引入');
      document.schemaVersion = '6.56';
      document.sections[0].components[0].props.series[0].field = 'regionId';
      await writeFile(target, JSON.stringify(document));
      expect(run([target]).status).toBe(1);
    }, 30_000);

    it('仓外Skill携带同源Report组合参考，并由报表创作入口触发读取', async (): Promise<void> => {
      const canonical = await readFile(
        'tools/authoring-governance/report/report-composition.md',
        'utf8',
      );
      expect(files.get('references/page-patterns/report-composition.md')).toBe(canonical);
      expect(files.get('references/report-patterns.md')).toContain(
        '](page-patterns/report-composition.md)',
      );
      const manifest: KnowledgeManifest = JSON.parse(
        requiredFixture(files.get('references/knowledge.json'), 'knowledge.json'),
      );
      expect(
        manifest.files.some(
          (entry: { file: string }): boolean =>
            entry.file === 'references/page-patterns/report-composition.md',
        ),
      ).toBe(true);
    });

    it('整目录复制后知识链接与机器索引闭合，所有生成内容有一致的版本和哈希', (): void => {
      validateReferenceLinks(files);
      const manifest: KnowledgeManifest = JSON.parse(
        requiredFixture(files.get('references/knowledge.json'), 'knowledge.json'),
      );
      expect(manifest.schemaVersion).toBe(versionPolicy.current);
      for (const entry of manifest.files) {
        expect(files.has(entry.file), entry.file).toBe(true);
        expect(createHash('sha256').update(requiredFixture(files.get(entry.file), 'files entry')).digest('hex'), entry.file).toBe(
          entry.sha256,
        );
      }
      const reference: ReferenceIndex = JSON.parse(
        requiredFixture(files.get('references/page-metadata/index.json'), 'index.json'),
      );
      expect(reference.schemaVersion).toBe(manifest.schemaVersion);
      for (const module of Object.keys(reference.modules)) {
        expect(files.has(`references/page-metadata/${module}`), module).toBe(true);
      }
      for (const item of [...reference.exampleCoverage, ...reference.branchCoverage]) {
        const file = item.file ?? item.negativeWitness?.file;
        if (file) {
          expect(files.has(`references/page-metadata/${file}`), file).toBe(true);
        }
      }
      for (const [file, content] of files) {
        if (file.endsWith('.md') || file.endsWith('.json')) {
          expect(content, file).not.toMatch(
            /packages\/|tools\/|docs\/|metriccanvas-authoring\/|page\/conformance\/|PAGE-(?:METADATA|PARAMETERS)\.md/,
          );
        }
      }
      const version = run(['--version']);
      expect(version.status, version.stderr).toBe(0);
      expect(JSON.parse(version.stdout).schemaVersion).toBe(manifest.schemaVersion);
    });

    // Each scenario launches one bounded Node process. Combining eight CLI
    // invocations made the shared 5s test deadline depend on CI runner load.
    it.each([
      ['valid', 0],
      ['file-name', 1],
      ['semantic', 1],
      ['syntax', 1],
      ['missing', 2],
      ['empty-directory', 2],
      ['directory', 0],
    ] as const)('无仓库和依赖的 CLI 场景：%s', async (scenario, status): Promise<void> => {
      const caseFolder = await mkdtemp(path.join(isolated, 'cli-'));
      const page: InlineExample = JSON.parse(
        requiredFixture(
          files.get('references/page-metadata/examples/inline-report.json'),
          'inline-report.json',
        ),
      );
      let target = path.join(caseFolder, `${page.id}.json`);
      let expectedErrors: unknown[] | undefined;
      if (scenario === 'file-name') {
        target = path.join(caseFolder, 'wrong-name.json');
        expectedErrors = fileNameErrors('wrong-name.json', page);
      }
      if (scenario === 'semantic') {
        page.sections[0].components[0].id = page.sections[0].components[1].id;
        const parsed = parsePage(page);
        expect(parsed.ok).toBe(false);
        if (!parsed.ok) {
          expectedErrors = parsed.errors;
        }
      }
      if (scenario !== 'missing' && scenario !== 'empty-directory') {
        await writeFile(target, scenario === 'syntax' ? '{broken' : JSON.stringify(page));
      }
      const result = run([
        scenario === 'directory' || scenario === 'empty-directory' ? caseFolder : target,
      ]);
      expect(result.error, result.stderr).toBeUndefined();
      expect(result.status, result.stderr).toBe(status);
      if (status !== 2) {
        const receipt: ValidationReceipt = JSON.parse(result.stdout);
        expect(receipt.ok).toBe(status === 0);
        if (expectedErrors) {
          expect(receipt.errors).toEqual(expectedErrors);
        }
        if (scenario === 'syntax') {
          expect(receipt.errors[0].type).toBe('SCHEMA_ERROR');
        }
      }
    });

    it('治理黄金样例与短片段均可通过产品校验，地名清单无仓外依赖', async (): Promise<void> => {
      const page: {
        schemaVersion: string;
        id: string;
        sections: object[];
        dataSources: Record<string, object>;
      } = JSON.parse(
        requiredFixture(
          files.get('references/governed/examples/golden-dashboard-ioc-overview.json'),
          'golden-dashboard-ioc-overview.json',
        ),
      );
      expect(parsePage(page).ok).toBe(true);
      const names: { maps: { world: { regions: string[]; sourceSha256: string } } } = JSON.parse(
        requiredFixture(files.get('references/map-regions.json'), 'map-regions.json'),
      );
      expect(names.maps.world.regions).toContain('China');
      expect(names.maps.world.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
      const snippets = [
        ...requiredFixture(files.get('references/component-recipes.md'), 'component-recipes.md').matchAll(/```json\n(?<snippet>[\s\S]*?)\n```/g),
      ];
      expect(snippets.length).toBe(3);
      const dimension = { type: 'string', role: 'dimension' };
      const measure = { type: 'number', role: 'measure' };
      for (const match of snippets) {
        const snippet = requiredFixture(match.groups?.snippet, 'recipe snippet');
        const document = {
          ...page,
          dataSources: {
            'activity-summary': {
              fields: { count: measure, delta: measure },
              source: { type: 'inline', rows: [{ count: 10, delta: 2 }] },
            },
            categories: {
              fields: { category: dimension, count: measure },
              source: { type: 'inline', rows: [{ category: '示例', count: 10 }] },
            },
            overview: {
              fields: { name: dimension, amount: measure },
              source: { type: 'inline', rows: [{ name: '示例', amount: 10 }] },
            },
          },
          sections: [{ id: 'example', components: [JSON.parse(snippet)] }],
        };
        const parsed = parsePage(document);
        expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
      }
    });

    it('默认快照在页面发现树之外，返回的文件路径可直接校验', async (): Promise<void> => {
      const pages = await mkdtemp(path.join(isolated, 'pages-'));
      const content = requiredFixture(files.get('references/page-metadata/examples/inline-report.json'), 'inline-report.json');
      const target = path.join(pages, `${JSON.parse(content).id}.json`);
      await writeFile(target, content);
      const discovered = [...pageFilesById(pages)];
      const receipt = captureSnapshot([target]);
      expect(path.dirname(receipt.folder)).toBe(path.resolve(tmpdir()));
      expect(path.isAbsolute(receipt.file)).toBe(true);
      expect(receipt.file).toBe(path.join(receipt.folder, path.basename(target)));
      expect([...pageFilesById(pages)]).toEqual(discovered);
      expect(receipt.sha256).toBe(createHash('sha256').update(content).digest('hex'));
      expect(run([receipt.file]).status).toBe(0);
      expect((await stat(receipt.file)).mode & 0o222).toBe(0);
      expect((await stat(path.join(receipt.folder, 'snapshot-manifest.txt'))).mode & 0o222).toBe(0);
    });

    it('连续默认快照使用不同目录，且不改变工作页面', async (): Promise<void> => {
      const target = path.join(isolated, 'repeat.json');
      const bytes = Buffer.from('{"id":"repeat"}\n');
      await writeFile(target, bytes);
      const first = captureSnapshot([target]);
      const second = captureSnapshot([target]);
      expect(second.folder).not.toBe(first.folder);
      expect(second.sha256).toBe(first.sha256);
      expect(await readFile(first.file)).toEqual(bytes);
      expect(await readFile(second.file)).toEqual(bytes);
      expect(await readFile(target)).toEqual(bytes);
    });

    it('默认快照保留无法解析的原始字节及哈希，工作页修复不改失败样本', async (): Promise<void> => {
      const target = path.join(isolated, 'invalid-bytes.json');
      const bytes = Buffer.concat([
        Buffer.from([0xef, 0xbb, 0xbf]),
        Buffer.from('{broken\r\n bytes  '),
        Buffer.from([0xff]),
      ]);
      await writeFile(target, bytes);
      const receipt = captureSnapshot([target]);
      expect(await readFile(receipt.file)).toEqual(bytes);
      expect(receipt.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      expect(run([receipt.file]).status).toBe(1);
      await writeFile(target, '{}');
      expect(snapshot(['--check', receipt.folder]).status).toBe(0);
      expect(await readFile(receipt.file)).toEqual(bytes);
    });

    it('显式尝试快照保留错误字节、拒绝覆盖并检测篡改', async (): Promise<void> => {
      const target = path.join(isolated, 'broken.json');
      const attempt = path.join(isolated, 'attempt-1');
      await writeFile(target, '{broken bytes');
      const receipt = captureSnapshot([target, attempt]);
      expect(receipt.folder).toBe(attempt);
      expect(receipt.file).toBe(path.join(attempt, 'broken.json'));
      expect(await readFile(path.join(attempt, 'broken.json'), 'utf8')).toBe('{broken bytes');
      await writeFile(target, '{different bytes');
      expect(snapshot([target, attempt]).status).toBe(1);
      expect(snapshot(['--check', attempt]).status).toBe(0);
      await chmod(path.join(attempt, 'broken.json'), 0o644);
      await writeFile(path.join(attempt, 'broken.json'), 'changed');
      expect(snapshot(['--check', attempt]).status).toBe(1);
    });

    it('快照拒绝已有空目录和缺失父目录，不隐式复用或创建父目录', async (): Promise<void> => {
      const target = path.join(isolated, 'explicit.json');
      await writeFile(target, '{}');
      const existing = await mkdtemp(path.join(isolated, 'existing-attempt-'));
      expect(snapshot([target, existing]).status).toBe(1);
      expect(await readdir(existing)).toEqual([]);
      expect(snapshot([target, path.join(isolated, 'missing-parent', 'attempt')]).status).toBe(1);
    });

    it('仓外安装支持绝对值阈值示例，并拒绝非正数配置', async (): Promise<void> => {
      const page: AbsoluteLimitPage = JSON.parse(
        await readFile(
          'packages/page/fixtures/contract-valid/table-absolute-display-limit.json',
          'utf8',
        ),
      );
      const target = path.join(isolated, `${page.id}.json`);
      await writeFile(target, JSON.stringify(page));
      const valid = run([target]);
      expect(valid.status, valid.stderr).toBe(0);
      page.sections[0].components[0].props.columns[2].children[0].absoluteDisplayLimit = 0;
      await writeFile(target, JSON.stringify(page));
      const invalid = run([target]);
      expect(invalid.status).toBe(1);
      expect(invalid.stdout).toContain(
        '/sections/0/components/0/props/columns/2/children/0/absoluteDisplayLimit',
      );
    });

    it('独立打包校验器与当前产品对所有契约向量给出相同结果', async (): Promise<void> => {
      const vectors: Array<{
        name: string;
        fileName: string;
        document: unknown;
        expected: unknown;
      }> = [];
      const folders = [
        'contracts/metriccanvas/page/conformance/valid',
        'contracts/metriccanvas/page/conformance/invalid',
      ];
      const batches = await Promise.all(folders.map(readContractVectors));
      for (const { prefix, name, value } of batches.flat()) {
        const document = prefix.endsWith('/invalid') ? value.input : value;
        if (!document) {
          throw new Error(`Missing contract vector input in ${prefix}/${name}`);
        }
        const fileName = `${document.id ?? 'invalid'}.json`;
        const parsed = parsePage(document);
        vectors.push({
          name,
          fileName,
          document,
          expected: parsed.ok ? fileNameErrors(fileName, parsed.page) : parsed.errors,
        });
      }
      const data = path.join(isolated, 'vectors.json');
      await writeFile(data, JSON.stringify(vectors));
      const runner = path.join(isolated, 'verify.mjs');
      await writeFile(
        runner,
        `import {readFileSync} from 'node:fs';
import {inspectPageDocument} from './skill/scripts/cli.mjs';
const cases=JSON.parse(readFileSync(new URL('./vectors.json',import.meta.url),'utf8'));
const out=[];for(const c of cases) out.push({name:c.name,errors:await inspectPageDocument(c.fileName,c.document)});
console.log(JSON.stringify(out));
`,
      );
      const result = spawnSync(process.execPath, [runner], {
        cwd: isolated,
        encoding: 'utf8',
        timeout: 20_000,
        maxBuffer: 8 * 1024 * 1024,
        env: { PATH: process.env.PATH },
      });
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(
        vectors.map((v): { name: string; errors: unknown } => ({ name: v.name, errors: v.expected })),
      );
      expect(vectors.length).toBeGreaterThan(100);
      // The isolated process retains its 20s deadline; include collection/serialization in the host budget.
    }, 30_000);

    it('仓外安装携带治理后 Dashboard 知识树、L1 黄金样例、scaffold-table.mjs 与 --lint 静态诊断', async (): Promise<void> => {
      expect(files.has('references/governed/mc-content.md')).toBe(true);
      expect(files.has('references/governed/catalog.json')).toBe(true);
      const catalog = JSON.parse(requiredFixture(files.get('references/governed/catalog.json'), 'catalog.json')) as {
        profile: string;
        examples: Array<{ id: string; file: string; pattern: string }>;
      };
      expect(catalog.profile).toBe('dashboard');
      expect(catalog.examples.length).toBeGreaterThanOrEqual(10);
      expect(files.has('references/governed/components/index.md')).toBe(true);
      const componentCards = [...files.keys()].filter(
        (key): boolean =>
          key.startsWith('references/governed/components/') &&
          key.endsWith('.md') &&
          key !== 'references/governed/components/index.md',
      );
      expect(componentCards.length).toBe(13);
      expect(files.has('references/governed/schemas/page-root.json')).toBe(true);
      expect(files.has('references/governed/schemas/components/table.json')).toBe(true);
      expect(files.has('references/governed/schemas/spec.json')).toBe(false);
      expect(files.has('references/governed/report/components/reportHeader.md')).toBe(true);
      expect(files.has('references/governed/report/schemas/components/reportHeader.json')).toBe(
        true,
      );
      for (const [rel, text] of files) {
        if (rel.startsWith('references/governed/') && rel.endsWith('.md')) {
          expect(text, rel).not.toMatch(
            /\b(?:content\.read|results\.normalize\.v2|PageBuildSpec|dataSource\.build|page\.bind)\b/,
          );
        }
      }
      for (const example of catalog.examples) {
        expect(files.has(`references/governed/${example.file}`), example.file).toBe(true);
        expect(files.has(`references/governed/${example.pattern}`), example.pattern).toBe(true);
      }

      const scaffoldDir = await mkdtemp(path.join(isolated, 'scaffold-'));
      const outputFile = path.join(scaffoldDir, 'sales-multi-metric-table.json');
      const scaffoldResult = spawnSync(
        process.execPath,
        [
          path.join(folder, 'scripts/cli.mjs'),
          'scaffold',
          '--kind',
          'multi-metric-paged-join',
          '--page-id',
          'sales-multi-metric-table',
          '--title',
          '销售多指标联查表',
          '--output',
          outputFile,
        ],
        { cwd: isolated, encoding: 'utf8', timeout: 10_000, env: { PATH: process.env.PATH } },
      );
      expect(scaffoldResult.status, scaffoldResult.stderr).toBe(0);
      const scaffoldReceipt = JSON.parse(scaffoldResult.stdout) as {
        ok: boolean;
        schemaVersion: string;
        warnings: Array<{ code: string }>;
        runtimePreconditions: Array<{ code: string }>;
      };
      expect(scaffoldReceipt.ok).toBe(true);
      expect(scaffoldReceipt.schemaVersion).toBe(versionPolicy.current);
      expect(scaffoldReceipt.warnings).toEqual([]);
      expect(scaffoldReceipt.runtimePreconditions.length).toBeGreaterThan(0);

      const validated = run(['--expected-layout', 'dashboard', '--lint', outputFile]);
      expect(validated.status, validated.stderr).toBe(0);
      const lintReceipt = JSON.parse(validated.stdout) as {
        ok: boolean;
        errors: unknown[];
        warnings: Array<{ code: string }>;
        runtimePreconditions: Array<{ code: string }>;
      };
      expect(lintReceipt.ok).toBe(true);
      expect(lintReceipt.errors).toEqual([]);
      expect(lintReceipt.warnings).toEqual([]);
      expect(lintReceipt.runtimePreconditions.length).toBeGreaterThan(0);
    });
  });
});

interface KnowledgeResponse {
  documentContext?: unknown;
  status?: string;
  needs?: unknown[];
  next: string;
  complete: boolean;
  scope: string;
  items: Array<{
    id: string;
    title: string;
    kind: string;
    path: string;
    field?: string;
    text?: string;
  }>;
}
interface Scenario {
  name: string;
  page: string;
  discover: string;
  owner: string;
  component: string;
  at?: string;
  rootAt?: string;
  expected: unknown;
  semantic: string;
  title: string;
}
const scenarios: Scenario[] = [
  {
    name: '数值精度',
    page: 'number-precision-five',
    discover: '最多五位',
    owner: 'table',
    component: 'precision-table',
    at: '/props/columns/5/field',
    expected: { data: 'main', field: 'plain5', format: 'number-5' },
    semantic: '五位',
    title: '带符号普通数值（6.17起）',
  },
  {
    name: '百分比与原值',
    page: 'authoring-percent-coverage',
    discover: '百分比 覆盖',
    owner: 'table',
    component: 'rate-table',
    at: '/props/columns/3/field',
    expected: { data: 'main', field: 'explicit', format: 'percent-1' },
    semantic: '百分比创作',
    title: '百分比创作与覆盖边界',
  },
  {
    name: '季度选择与查询',
    page: 'period-filter-quarter-page',
    discover: 'period-filter-quarter-page',
    owner: 'table',
    component: 'sales-table',
    rootAt: '/filters/0/default',
    expected: { mode: 'quarter', value: '2026-Q4' },
    semantic: '期间选择',
    title: '期间选择与查询消费',
  },
  {
    name: '跨页导航目标输入',
    page: 'navigation-detail-page',
    discover: 'IOC B5',
    owner: 'text',
    component: 'default-list',
    at: '/props/links/0',
    expected: {
      label: '使用默认条件重新打开清单',
      href: '/pages/ioc-header-navigation-list-demo?origin=详情入口',
      validateTargetInputs: true,
    },
    semantic: '链接传参',
    title: '链接传参与目标页签',
  },
  {
    name: 'IOC页头布局归属',
    page: 'ioc-header-models',
    discover: '模型 时间范围',
    owner: 'iocHeader',
    component: 'page-header',
    at: '/props/presentation',
    expected: { layout: 'inline', collapse: 'none' },
    semantic: '公共页头',
    title: 'IOC 公共页头（6.36）',
  },
  {
    name: '组合卡内独立筛选图表',
    page: 'chart-local-filter-page',
    discover: '图表独立筛选',
    owner: 'barChart',
    component: 'orders',
    at: '/data',
    expected: { main: 'orders-data' },
    semantic: '独立筛选',
    title: '独立筛选按钮组',
  },
  {
    name: '多查询关联与筛选豁免',
    page: 'record-join-query-page',
    discover: '审批记录 按需分页',
    owner: 'table',
    component: 'rejection-details-table',
    rootAt: '/dataSources/rejection-overview/source/members/basic/notApplicableFilters/0',
    expected: 'mtime',
    semantic: '审批记录',
    title: '审批记录与当前信息补列（6.66）',
  },
  {
    name: '异字段合并成员复合行键',
    page: 'paged-union-composite-key',
    discover: '异字段映射',
    owner: 'table',
    component: 'opinions-table',
    rootAt: '/dataSources/opinions/source/members/commercial/rowKeyFields/1',
    expected: 'commercial-office',
    semantic: '成员行键',
    title: '分页合并成员行键策略（6.73）',
  },
  {
    name: '独立详情视图组件槽',
    page: 'detail-views',
    discover: '详情视图 验收',
    owner: 'table',
    component: 'detail-table',
    at: '/props/pagination',
    expected: { mode: 'local', pageSize: 10 },
    semantic: 'detailViews',
    title: 'IOC 页头进入分区（6.81）',
  },
];

describe('local-authoring-consumption-scenarios', (): void => {
  const install = mkdtempSync(path.join(tmpdir(), 'authoring-consumption-matrix-'));
  const skill = path.join(install, 'skill');
  const telemetry = new Map<string, { calls: number; bytes: number; max: number }>();
  let model: { modules: Record<string, { semantics: string[] }> };

  function execute(name: string, args: string[]): SpawnSyncReturns<string> {
    const result = spawnSync(
      process.execPath,
      [path.join(skill, 'scripts/cli.mjs'), 'knowledge', ...args],
      {
        cwd: install,
        encoding: 'utf8',
        timeout: 15_000,
        env: { PATH: process.env.PATH },
      },
    );
    const bytes = Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr);
    const prior = telemetry.get(name) ?? { calls: 0, bytes: 0, max: 0 };
    telemetry.set(name, {
      calls: prior.calls + 1,
      bytes: prior.bytes + bytes,
      max: Math.max(prior.max, bytes),
    });
    return result;
  }
  function read(name: string, args: string[]): KnowledgeResponse {
    const result = execute(name, args);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe('');
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(args[0] === 'find' ? 1024 : 2048);
    expect(result.stdout).not.toMatch(
      /PRIVATE_SCENARIO_ROW|PRIVATE_SCENARIO_QUERY|dsl_list|output_fields/u,
    );
    return JSON.parse(result.stdout);
  }
  function pages(name: string, args: string[]): KnowledgeResponse[] {
    const results: KnowledgeResponse[] = [];
    let cursor: string | undefined;
    do {
      const result = read(name, [...args, ...(cursor ? ['--cursor', cursor] : [])]);
      results.push(result);
      cursor = result.next;
      expect(results.length).toBeLessThan(100);
    } while (cursor);
    expect(requiredFixture(results.at(-1), 'at result').complete).toBe(true);
    return results;
  }
  function exampleFile(id: string): string {
    return path.join(skill, 'references/page-metadata/examples', `${id}.json`);
  }
  function semanticText(id: string): string {
    const [, module, section] = id.split(':');
    const index = Number(section);
    if (!/^\d+$/.test(section) || !Number.isSafeInteger(index)) {
      throw new Error(`Invalid semantic section: ${id}`);
    }
    const entry = requiredFixture(model.modules[module], id);
    return requiredFixture(entry.semantics[index], id);
  }
  function readWholeSemantic(name: string, id: string): void {
    const responses = pages(name, ['show', '--id', id, '--select', 'text']);
    const actual = responses
      .flatMap((response): KnowledgeResponse['items'] => response.items)
      .map((item): string | undefined => item.text)
      .join('');
    expect(actual).toBe(semanticText(id));
  }
  function scenarioSemantic(scenario: Scenario, id: string): void {
    const found = read(scenario.name, [
      'find',
      '--kind',
      'semantic',
      '--example',
      id,
      '--query',
      scenario.semantic,
    ]);
    const selected = found.items.find((item): boolean => item.title === scenario.title);
    expect(selected, scenario.title).toBeDefined();
    expect(found.scope).toContain('module-level');
    if (!selected) {
      throw new Error(scenario.title);
    }
    readWholeSemantic(scenario.name, selected.id);
  }

  beforeAll((): void => {
    cpSync('metriccanvas-authoring/skill/metriccanvas-local-authoring', skill, { recursive: true });
    const envelope: { data: string } = JSON.parse(
      readFileSync(path.join(skill, 'references/authoring-knowledge/model.json'), 'utf8'),
    );
    model = JSON.parse(gunzipSync(Buffer.from(envelope.data, 'base64'), { maxOutputLength: 8_000_000 }).toString());
  });
  afterAll((): void => {
    const report = process.env.METRICCANVAS_SCENARIO_REPORT;
    if (report) {
      writeFileSync(
        path.resolve(report),
        JSON.stringify(Object.fromEntries(telemetry), null, 2),
      );
    }
    rmSync(install, { recursive: true, force: true });
  });

  // Deterministic CLI coverage and byte receipts; this is not an independent model-cost trial.
  describe('跨能力的仓外CLI渐进消费场景', (): void => {
    it.each(scenarios)('$name：发现、定位片段并完整读取实际关联规则', (scenario): void => {
      const original = readFileSync(exampleFile(scenario.page));
      const found = read(scenario.name, [
        'find',
        '--kind',
        'example',
        '--owner',
        scenario.owner,
        '--query',
        scenario.discover,
      ]);
      const id = `example:${scenario.page}`;
      expect(found.items).toContainEqual(expect.objectContaining({ id }));
      const outlines = pages(scenario.name, ['show', '--id', id, '--select', 'outline']);
      const component = outlines
        .flatMap((outline): KnowledgeResponse['items'] => outline.items)
        .find((item): boolean => item.id === scenario.component);
      expect(component).toMatchObject({ id: scenario.component, type: scenario.owner });
      const at = scenario.rootAt ?? requiredFixture(component, 'component').path + scenario.at;
      const snippet = read(scenario.name, ['show', '--id', id, '--select', 'snippet', '--at', at]);
      expect(snippet).toMatchObject({ id, at, complete: true, value: scenario.expected });
      scenarioSemantic(scenario, id);
      expect(readFileSync(exampleFile(scenario.page))).toEqual(original);
      expect(requiredFixture(telemetry.get(scenario.name), 'telemetry entry').calls).toBeGreaterThanOrEqual(5);
      expect(requiredFixture(telemetry.get(scenario.name), 'telemetry entry').bytes).toBeGreaterThan(0);
    });

    it('多来源目录的末页包含第二成员，不把首屏或not-assessed当完成', (): void => {
      const args = [
        'show',
        '--id',
        'example:paged-union-composite-key',
        '--select',
        'dependencies',
        '--at',
        '/sections/1/components/0/props/columns/0',
        '--limit',
        '1',
      ];
      const responses = pages('合并依赖完整分页', args);
      expect(responses[0]).toMatchObject({
        complete: false,
        dependenciesResolved: 'not-assessed',
        total: 6,
      });
      const items = responses.flatMap((response): KnowledgeResponse['items'] => response.items);
      expect(items.filter((item): boolean => item.kind === 'source').map((item): string => item.id)).toEqual([
        'opinions',
        'contract',
        'commercial',
      ]);
      expect(items.filter((item): boolean => item.kind === 'field').map((item): string | undefined => item.field)).toEqual([
        'approver',
        'memberId',
        'localRowId',
      ]);
      expect(requiredFixture(responses.at(-1), 'at result').items).toContainEqual(
        expect.objectContaining({ id: 'commercial', type: 'query' }),
      );
      const changedArgs = args.map((value): string =>
        value === '/sections/1/components/0/props/columns/0'
          ? '/sections/1/components/0/props/columns/1'
          : value,
      );
      const changed = execute('合并依赖错误游标', [...changedArgs, '--cursor', responses[0].next]);
      expect(changed.status).toBe(1);
      expect(changed.stderr).toContain('Stale');
    });

    it('共享筛选与补列依赖都来自真实关系，查询正文不进入目录', (): void => {
      const chart = pages('图表局部筛选依赖', [
        'show',
        '--id',
        'example:chart-local-filter-page',
        '--select',
        'dependencies',
        '--at',
        '/sections/0/components/0/props/components/1',
      ]);
      expect(chart.flatMap((page): KnowledgeResponse['items'] => page.items)).toContainEqual({
        kind: 'filter',
        role: 'runtime',
        id: 'orders-region',
        at: '/filters/0',
      });
      const join = pages('关联补列依赖', [
        'show',
        '--id',
        'example:record-join-query-page',
        '--select',
        'dependencies',
        '--at',
        '/sections/0/components/0/props/columns/3',
      ]);
      expect(
        join
          .flatMap((page): KnowledgeResponse['items'] => page.items)
          .filter((item): boolean => item.kind === 'source')
          .map((item): string => item.id),
      ).toEqual(['rejection-overview', 'rejection-details', 'business-basic']);
      expect(join.flatMap((page): KnowledgeResponse['items'] => page.items)).toContainEqual(
        expect.objectContaining({
          field: 'biz-owner-name',
          source: 'rejection-overview',
          contract: { type: 'string', role: 'dimension', label: '商务责任人', nullable: true },
        }),
      );
    });

    it('未登记关联不会臆造语义；明确缺口允许全局发现，而非把空目录当不支持', (): void => {
      const scoped = read('无关联与显式回退', [
        'find',
        '--kind',
        'semantic',
        '--example',
        'example:component-compositeCard',
        '--query',
        '独立筛选',
      ]);
      expect(scoped.items).toEqual([]);
      expect(scoped.complete).toBe(true);
      const global = read('无关联与显式回退', [
        'find',
        '--kind',
        'semantic',
        '--query',
        '独立筛选',
      ]);
      expect(global.items).toContainEqual(
        expect.objectContaining({ owner: 'filters', title: '独立筛选按钮组' }),
      );
      expect(
        execute('未知示例身份', [
          'find',
          '--kind',
          'semantic',
          '--example',
          'example:invented',
          '--query',
          '独立筛选',
        ]).status,
      ).toBe(1);
    });

    it('CLI大目标的嵌套槽位不泄漏载荷，冲突owner与缺判别条件不得猜测', (): void => {
      const target: FirstComponent<{ components: Array<{ type?: string }> }> & {
        dataSources: Record<string, object>;
      } = JSON.parse(readFileSync(exampleFile('chart-local-filter-page'), 'utf8'));
      target.dataSources.private = {
        source: { type: 'inline', rows: [{ note: 'PRIVATE_SCENARIO_ROW'.repeat(10_000) }] },
      };
      target.dataSources.secret = {
        source: { type: 'query', query: { body: 'PRIVATE_SCENARIO_QUERY' } },
      };
      const file = path.join(install, 'large-target.json');
      const original = JSON.stringify(target);
      writeFileSync(file, original);
      const at = '/sections/0/components/0/props/components/1/props/categoryField';
      const actual = read('大目标局部定位', ['find', '--document', file, '--at', at]);
      expect(actual.documentContext).toEqual({ status: 'resolved', documentAt: at });
      expect(actual.items).toEqual([
        {
          id: 'schema:#/definitions/barChartComponent/properties/props/properties/categoryField',
          owner: 'barChartComponent',
        },
      ]);
      expect(
        execute('冲突owner', ['find', '--document', file, '--at', at, '--owner', 'tableComponent'])
          .status,
      ).toBe(1);
      const misplaced = read('错误层级属性', [
        'find',
        '--document',
        file,
        '--at',
        '/sections/0/components/0/props/components/1/categoryField',
      ]);
      expect(misplaced).toMatchObject({
        status: 'not-found',
        contextAt: '/sections/0/components/0/props/components/1',
        items: [{ id: 'schema:#/definitions/barChartComponent', owner: 'barChartComponent' }],
      });
      expect(readFileSync(file, 'utf8')).toBe(original);
      expect(readFileSync(file, 'utf8')).toBe(original);
      delete target.sections[0].components[0].props.components[1].type;
      writeFileSync(file, JSON.stringify(target));
      const unknown = read('缺判别条件', ['find', '--document', file, '--at', at]);
      expect(unknown.status).toBe('needs-context');
      expect(unknown.complete).toBe(false);
      expect(unknown.needs).toContainEqual(
        expect.objectContaining({ documentAt: '/sections/0/components/0/props/components/1/type' }),
      );
      expect(readFileSync(file, 'utf8')).toBe(JSON.stringify(target));
      expect(original.length).toBeGreaterThan(200_000);
    });
  });
});

describe('local-authoring-table-filter-search', (): void => {
  it.each(['dynamic', 'static', 'current'])(
    'preserves candidate search when projecting %s examples with a legacy toolbar',
    (kind): void => {
      const document: SearchExample = JSON.parse(
        readFileSync(
          'packages/page/fixtures/contract-valid/table-header-filter-search.json',
          'utf8',
        ),
      );
      const index = kind === 'static' ? 0 : 3;
      document.schemaVersion = kind === 'current' ? '6.112' : '6.111';
      document.dashboardToolbar = 'hidden';
      document.sections[0].components = [document.sections[0].components[index]];
      delete requiredFixture(
        document.sections[0].components[0].props.columns[1].filterable,
        'legacy filter',
      ).showSearch;
      const raw = JSON.stringify(document);
      const file = 'page/reference/examples/legacy-search.json';
      const inputs = new Map([[file, raw]]);
      const result: SearchExample = JSON.parse(
        requiredFixture(
          referenceProjection(inputs).get('examples/legacy-search.json'),
          'legacy-search.json',
        ),
      );
      expect(parsePage(result).ok).toBe(true);
      expect(
        requiredFixture(
          result.sections[0].components[0].props.columns[1].filterable,
          'upgraded filter',
        ).showSearch,
      ).toBe(kind === 'dynamic' ? true : undefined);
      expect(document).toEqual(JSON.parse(raw));
      expect(inputs.get(file)).toBe(raw);
    },
  );
});

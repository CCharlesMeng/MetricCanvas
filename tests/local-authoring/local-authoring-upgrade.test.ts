import { readFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { upgradePageDocument } from '../../packages/page/src/upgrade/upgrade-document';
import { parsePage } from '../../packages/page/src/validate';
import { canonicalizeJson } from '../../packages/page/src/canonical-json';
import { versionPolicy } from '../../packages/page/src/version';
import { walkDocumentComponents } from '../../packages/page/src/components/component-walk';

interface UpgradeComponent {
  id: string;
  type: string;
  unknown?: boolean;
  layout: { span: number; before?: { text: string } };
  visibleWhen?: { filter: string; part: string; op: string; values: string[] };
  props: {
    title?: string | { param: string };
    filter?: { unknown?: boolean };
    filterIds?: string[];
    components?: UpgradeComponent[];
    body?: string;
    actions?: Array<{
      on: string;
      navigate: { page: string; setParams: Record<string, string> };
    }>;
  };
}
interface UpgradeFixture {
  schemaVersion: string;
  layout?: string;
  layoutForm?: string;
  meta: { title: string };
  filters: Array<{ id: string }>;
  dataSources: Record<string, object>;
  sections: Array<{ components: UpgradeComponent[] }>;
}

const fixture = <T extends string>(name: T): T extends 'schema-upgrade-demo' ? UpgradeDemo : UpgradeFixture =>
  JSON.parse(readFileSync(`tools/fixtures/local-authoring-upgrade/${name}.json`, 'utf8'));
type UpgradeDemo = UpgradeFixture & {
  sections: Array<{
    components: Array<{
      props: {
        columns: Array<{
          unit?: string;
          filterable?: { mode: string; showSelectAll: boolean };
          arrowRule?: { mode: string; positive: string; negative: string };
        }>;
      };
    }>;
  }>;
};
const base = (): UpgradeDemo => fixture('schema-upgrade-demo');

describe('旧页面的显式创作期升级', (): void => {
  it('Playground 文件来自同一旧页面，升级后仅继续修改要求的标题', (): void => {
    const result = upgradePageDocument(base());
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    result.document.meta = { ...result.document.meta, title: '已升级：继续开发旧页面' };
    const card = result.document.sections[0].components[0];
    if (card.type === 'metricCard') {
      card.props.title = '继续开发：GMV';
    }
    const demo: typeof import('../../packages/page/fixtures/compat/schema-upgrade-demo.json') =
      JSON.parse(readFileSync('packages/page/fixtures/compat/schema-upgrade-demo.json', 'utf8'));
    expect(demo).toEqual(result.document);
    expect(parsePage(demo).ok).toBe(true);
  });

  it('同步最新协议后完整保留对象查询，不将新能力伪装成旧版本', (): void => {
    const input: typeof import('../../packages/page/fixtures/contract-valid/object-query-page.json') & {
      dashboardToolbar?: string;
    } = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/object-query-page.json', 'utf8'),
    );
    input.dashboardToolbar = 'hidden';
    const result = upgradePageDocument(input);
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.document.dataSources).toEqual(input.dataSources);
    expect(parsePage(result.document).ok).toBe(true);
    expect(upgradePageDocument({ ...input, schemaVersion: '6.51' }).ok).toBe(false);
  });
  it.each([
    '5.0',
    '5.1',
    '5.2',
    '5.3',
    '5.4',
    ...Array.from({ length: versionPolicy.minor + 1 }, (_, minor): string => `6.${minor}`),
  ])('%s 保留数据、绑定、形态和源文件，结果可继续开发', (schemaVersion): void => {
    const input = { ...base(), schemaVersion };
    const before = canonicalizeJson(input);
    const result = upgradePageDocument(input);
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.document.schemaVersion).toBe(versionPolicy.current);
    expect(result.document.layout).toBe('dashboard');
    expect(result.document).not.toHaveProperty('layoutForm');
    expect(result.document.dataSources).toEqual(input.dataSources);
    expect(result.document.sections).toEqual(input.sections);
    expect(canonicalizeJson(input)).toBe(before);
    result.document.meta = { title: '升级后继续修改标题' };
    expect(parsePage(result.document).ok).toBe(true);
    const repeated = upgradePageDocument(result.document);
    expect(repeated).toMatchObject({ ok: true, changed: false, changes: [] });
  });

  it.each(['4.0', '5.5', '7.0', '6.01', '6.0.1', `6.${versionPolicy.minor + 1}`, undefined])(
    '未知或未来版本 %s 明确拒绝',
    (schemaVersion): void => {
      const result = upgradePageDocument({ ...base(), schemaVersion });
      expect(result).toMatchObject({
        ok: false,
        errors: [expect.objectContaining({ path: '/schemaVersion' })],
      });
      expect(result).not.toHaveProperty('document');
    },
  );

  it('检查原始能力下限，不用新版版本号掩盖错误；不支持降级', (): void => {
    const input = base();
    input.sections[0].components[0].layout.before = { text: '=' };
    expect(upgradePageDocument(input)).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ path: expect.stringContaining('/layout/before') })],
    });
    expect(upgradePageDocument(base(), '6.44').ok).toBe(false);
  });

  it('非法属性、双布局和不完整查询仍被拒绝，不写出半成品', (): void => {
    for (const input of [
      { ...base(), layout: 'dashboard' },
      { ...base(), invented: true },
      { ...base(), dataSources: {} },
    ]) {
      const before = canonicalizeJson(input);
      const result = upgradePageDocument(input);
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty('document');
      expect(canonicalizeJson(input)).toBe(before);
    }
  });

  it('5.x 导航沿用既有只读转换，保持行字段传参', (): void => {
    const input = { ...base(), schemaVersion: '5.4' };
    input.sections[0].components[0].props.actions = [
      { on: 'click', navigate: { page: 'detail', setParams: { amount: 'gmv' } } },
    ];
    const result = upgradePageDocument(input);
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.document.sections[0].components[0]).toMatchObject({
      props: {
        actions: [
          {
            navigate: { href: '/pages/detail', query: { amount: { source: 'row', field: 'gmv' } } },
          },
        ],
      },
    });
    expect(input.sections[0].components[0].props.actions[0].navigate.page).toBe('detail');
  });

  it('迁移四类图表筛选，保留身份、查询、默认值和容器跨度', (): void => {
    const input = fixture('chart-filter');
    const before = canonicalizeJson(input);
    const result = upgradePageDocument(input);
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.document.filters).toEqual(input.filters);
    expect(result.document.dataSources).toEqual(input.dataSources);
    expect(result.changes.filter((change): boolean => change.rule === 'chart-filter')).toHaveLength(4);
    const originals = new Map<string, unknown>();
    walkDocumentComponents(result.document, (component): Map<string, unknown> =>
      originals.set(String(component.id), component),
    );
    for (const component of input.sections[0].components.slice(0, 4)) {
      const { filter, ...props } = component.props;
      expect(originals.get(component.id)).toMatchObject({
        id: component.id,
        props,
        layout: { span: 12 },
      });
      expect(originals.get(`${component.id}-group`)).toMatchObject({ layout: component.layout });
      expect(originals.get(`${component.id}-filter`)).toMatchObject({ props: filter });
    }
    expect(parsePage(input).ok).toBe(false);
    expect(canonicalizeJson(input)).toBe(before);
    expect(upgradePageDocument(result.document)).toMatchObject({ ok: true, changed: false });
  });

  it('嵌套组合卡、无效筛选和额外图表属性不会被静默丢弃', (): void => {
    const nested = fixture('chart-filter');
    nested.schemaVersion = versionPolicy.current;
    const chart = nested.sections[0].components[0];
    nested.sections[0].components = [
      {
        id: 'existing-card',
        type: 'compositeCard',
        layout: { span: 12 },
        props: { components: [chart] },
      },
    ];
    expect(upgradePageDocument(nested)).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ path: expect.stringContaining('/props/filter') })],
    });
    const invalid = fixture('chart-filter');
    if (!invalid.sections[0].components[0].props.filter) {
      throw new Error('Missing legacy chart filter');
    }
    invalid.sections[0].components[0].props.filter.unknown = true;
    expect(upgradePageDocument(invalid).ok).toBe(false);
    const unknown = fixture('chart-filter');
    unknown.sections[0].components[0].unknown = true;
    expect(upgradePageDocument(unknown).ok).toBe(false);
  });

  it('生成组件 id 避开已有身份，保留显隐条件', (): void => {
    const input = fixture('chart-filter');
    const chart = input.sections[0].components[0];
    chart.visibleWhen = {
      filter: input.filters[0].id,
      part: 'values',
      op: 'containsAny',
      values: ['CN'],
    };
    input.sections[0].components.push({
      id: `${chart.id}-filter`,
      type: 'text',
      layout: { span: 12 },
      props: { body: '保留' },
    });
    const result = upgradePageDocument(input);
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.document.sections[0].components[0]).toMatchObject({
      visibleWhen: chart.visibleWhen,
      props: {
        components: expect.arrayContaining([
          expect.objectContaining({ id: `${chart.id}-filter-1` }),
        ]),
      },
    });
  });

  it.each(['6.5', '6.6'])('%s 的数组参数以具体诊断阻止语义变化', (schemaVersion): void => {
    expect(
      upgradePageDocument({
        ...base(),
        schemaVersion,
        params: [{ id: 'title', type: 'string', value: '原值' }],
      }),
    ).toMatchObject({ ok: false, errors: [expect.objectContaining({ path: '/params' })] });
  });

  it('升级语义缺口不阻止仍合法的旧页面继续修改标题', (): void => {
    const input = {
      ...base(),
      schemaVersion: '6.5',
      params: [{ id: 'caption', type: 'string', value: '原固定文字' }],
    };
    input.sections[0].components[0].props.title = { param: 'caption' };
    expect(parsePage(input).ok).toBe(true);
    expect(upgradePageDocument(input)).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ path: '/params' })],
    });
    input.meta.title = '沿用旧版本继续开发';
    expect(parsePage(input).ok).toBe(true);
    expect(input.schemaVersion).toBe('6.5');
    expect(input.params).toEqual([{ id: 'caption', type: 'string', value: '原固定文字' }]);
  });

  it.each(['6.13', '6.14'])('%s 的页头期间联动保留原件并报告缺口', (schemaVersion): void => {
    const input = { ...base(), schemaVersion };
    input.sections[0].components.push({
      id: 'header',
      type: 'reportHeader',
      layout: { span: 12 },
      props: { title: '标题', filterIds: ['period'] },
    });
    expect(upgradePageDocument(input)).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ path: '/sections/0/components/2/props/filterIds' })],
    });
  });
});

describe('仓外安装升级工具', (): void => {
  let folder: string;
  beforeAll(async (): Promise<void> => {
    folder = await mkdtemp(path.join(tmpdir(), 'mc-page-upgrade-'));
    await cp(
      'metriccanvas-authoring/skill/metriccanvas-local-authoring',
      path.join(folder, 'skill'),
      { recursive: true },
    );
  });
  afterAll(async (): Promise<void> => {
    await rm(folder, { recursive: true, force: true });
  });
  const run = (args: string[]): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, [path.join(folder, 'skill/scripts/cli.mjs'), 'upgrade', ...args], {
      cwd: folder,
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
      timeout: 10000,
    });

  it('检查不写文件；写出保留精确原始字节、哈希、报告，校验后可继续开发', async (): Promise<void> => {
    const source = path.join(folder, 'schema-upgrade-demo.json');
    const bytes = Buffer.from(`\n${JSON.stringify(base(), null, 4)}\n`);
    await writeFile(source, bytes);
    const entries = await readdir(folder);
    const dryRun = run([source]);
    expect(dryRun.status, dryRun.stderr).toBe(0);
    expect(JSON.parse(dryRun.stdout)).toMatchObject({ ok: true, status: 'ready' });
    expect(await readdir(folder)).toEqual(entries);
    const output = path.join(folder, 'attempt-1');
    const migrated = run([source, '--out-dir', output]);
    expect(migrated.status, migrated.stderr).toBe(0);
    expect(await readFile(source)).toEqual(bytes);
    expect(await readFile(path.join(output, 'original/schema-upgrade-demo.json'))).toEqual(bytes);
    const report: { inputSha256: string; output: string } = JSON.parse(
      await readFile(path.join(output, 'migration.json'), 'utf8'),
    );
    expect(report.inputSha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    const document: { meta: { title: string } } = JSON.parse(await readFile(report.output, 'utf8'));
    document.meta.title = '继续开发成功';
    await writeFile(report.output, JSON.stringify(document));
    const validation = spawnSync(
      process.execPath,
      [path.join(folder, 'skill/scripts/cli.mjs'), 'validate', report.output],
      { cwd: folder, encoding: 'utf8' },
    );
    expect(validation.status, validation.stderr).toBe(0);
    expect(await readFile(path.join(output, 'original/schema-upgrade-demo.json'))).toEqual(bytes);
  });

  it('已有输出目录保持原样，不覆盖原件或失败尝试', async (): Promise<void> => {
    const source = path.join(folder, 'conflict-source.json');
    const bytes = JSON.stringify(base());
    await writeFile(source, bytes);
    const output = await mkdtemp(path.join(folder, 'existing-attempt-'));
    await writeFile(path.join(output, 'keep.txt'), '保留已有尝试');
    expect(run([source, '--out-dir', output]).status).toBe(2);
    expect(await readFile(source, 'utf8')).toBe(bytes);
    expect(await readdir(output)).toEqual(['keep.txt']);
    expect(await readFile(path.join(output, 'keep.txt'), 'utf8')).toBe('保留已有尝试');
  });

  it.each([
    {
      name: 'unit',
      apply: (document: ReturnType<typeof base>): void => {
        document.sections[0].components[1].props.columns[1].unit = '元';
      },
    },
    {
      name: 'select-all',
      apply: (document: ReturnType<typeof base>): void => {
        document.sections[0].components[1].props.columns[0].filterable = {
          mode: 'select',
          showSelectAll: true,
        };
      },
    },
    {
      name: 'arrows',
      apply: (document: ReturnType<typeof base>): void => {
        document.sections[0].components[1].props.columns[1].arrowRule = {
          mode: 'sign',
          positive: 'up',
          negative: 'down',
        };
      },
    },
  ])('旧页先升级再新增 $name：版本、字段位置、原件及完整校验闭环', async ({ name, apply }): Promise<void> => {
    const original = base();
    original.schemaVersion = '6.93';
    original.layout = original.layoutForm;
    delete original.layoutForm;
    expect(parsePage(original).ok).toBe(true);
    const premature: UpgradeDemo = JSON.parse(JSON.stringify(original));
    apply(premature);
    expect(parsePage(premature).ok).toBe(false);

    const source = path.join(folder, 'schema-upgrade-demo.json');
    const bytes = Buffer.from(`${JSON.stringify(original, null, 2)}\n`);
    await writeFile(source, bytes);
    const output = path.join(folder, `new-feature-${name}`);
    const migrated = run([source, '--out-dir', output]);
    expect(migrated.status, migrated.stderr).toBe(0);
    const receipt: { output: string } = JSON.parse(migrated.stdout);
    const upgraded: UpgradeDemo = JSON.parse(await readFile(receipt.output, 'utf8'));
    expect(upgraded.schemaVersion).toBe(versionPolicy.current);
    apply(upgraded);
    await writeFile(source, JSON.stringify(upgraded));
    const validation = spawnSync(
      process.execPath,
      [path.join(folder, 'skill/scripts/cli.mjs'), 'validate', source],
      { cwd: folder, encoding: 'utf8' },
    );
    expect(validation.status, validation.stdout + validation.stderr).toBe(0);
    expect(upgraded.dataSources).toEqual(original.dataSources);
    expect(upgraded.sections[0].components[1].props.columns).toEqual(
      premature.sections[0].components[1].props.columns,
    );
    expect(JSON.parse(await readFile(source, 'utf8')).schemaVersion).toBe(versionPolicy.current);
    expect(await readFile(path.join(output, 'original/schema-upgrade-demo.json'))).toEqual(bytes);
  });

  // Each scenario owns one CLI startup and the unchanged default five-second test budget.
  it('未来版本不产生迁移目录或改写输入', async (): Promise<void> => {
    const source = path.join(folder, 'future.json');
    const output = path.join(folder, 'must-not-exist');
    const bytes = JSON.stringify({ ...base(), schemaVersion: '7.0' });
    await writeFile(source, bytes);
    const result = run([source, '--out-dir', output]);
    expect(result.status).toBe(1);
    const report: { ok: boolean; status: string; input: string; inputSha256: string } = JSON.parse(
      result.stdout,
    );
    expect(report).toMatchObject({
      ok: false,
      status: 'blocked',
      input: source,
      inputSha256: createHash('sha256').update(bytes).digest('hex'),
    });
    for (const key of ['document', 'changed', 'output']) {
      expect(report).not.toHaveProperty(key);
    }
    expect(await readdir(folder)).not.toContain('must-not-exist');
    expect(await readFile(source, 'utf8')).toBe(bytes);
  });

  it('非法 JSON 不产生迁移目录或改写输入', async (): Promise<void> => {
    const source = path.join(folder, 'malformed.json');
    const output = path.join(folder, 'malformed-output');
    await writeFile(source, '{invalid');
    expect(run([source, '--out-dir', output]).status).toBe(2);
    expect(await readFile(source, 'utf8')).toBe('{invalid');
    expect(await readdir(folder)).not.toContain('malformed-output');
  });

  it.each([['--target'], ['--out-dir', 'x', '--out-dir', 'y']])(
    '错误参数 %j 明确拒绝',
    (...args): void => {
      expect(run(['missing.json', ...args]).status).toBe(2);
    },
  );

  it('仓外可读取帮助', (): void => {
    expect(run(['--help']).status).toBe(0);
  });

  it('仓外可读取当前协议版本', (): void => {
    expect(JSON.parse(run(['--version']).stdout).schemaVersion).toBe(versionPolicy.current);
  });
});

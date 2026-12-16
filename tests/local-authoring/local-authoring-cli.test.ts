import { cpSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';

describe('local-authoring-context-cli', (): void => {
  const root = mkdtempSync(path.join(tmpdir(), 'authoring-context-installed-'));
  const skill = path.join(root, 'skill');
  const bridge = path.join(root, 'mc-content');
  const firstTable = '/sections/0/components/0/props/tabs/0/components/0';
  const secondTable = '/sections/0/components/0/props/tabs/1/component';
  const formatId = 'schema:#/definitions/staticFieldBinding/anyOf/1/properties/format';
  const exportId =
    'schema:#/definitions/tableComponent/properties/props/properties/toolbar/properties/export/properties/format';

  function table(): {
    id: string;
    type: string;
    data: Record<string, string>;
    props: Record<string, unknown>;
  } {
    return {
      id: 'duplicate',
      type: 'table',
      data: { main: 'rows', compare: 'remote' },
      props: {
        columns: [
          {
            field: {
              data: 'rows',
              field: 'createdAt',
              format: { type: 'time', pattern: 'YYYY-MM-DD' },
            },
          },
        ],
        toolbar: { export: { format: 'xlsx' } },
      },
    };
  }
  function document(): {
    dataSources: Record<string, unknown>;
    repairNote?: string;
    sections: Array<{
      components: Array<{
        id: string;
        type: string;
        props: {
          tabs: [
            { id: string; label?: string; components: Array<ReturnType<typeof table>> },
            { id: string; component: ReturnType<typeof table> },
          ];
        };
      }>;
    }>;
  } {
    // Missing page identity/version, component layout/data and Tab labels are deliberate.
    return {
      dataSources: {
        rows: { source: { type: 'inline', rows: [{ secret: 'PRIVATE_ROWS' }] } },
        remote: { source: { type: 'query', query: { body: 'RAW_QUERY' } } },
      },
      sections: [
        {
          components: [
            {
              id: 'duplicate',
              type: 'tabContainer',
              props: {
                tabs: [
                  { id: 'duplicate', components: [table()] },
                  { id: 'duplicate', component: table() },
                ],
              },
            },
          ],
        },
      ],
    };
  }
  function target(value: unknown): string {
    const file = path.join(root, 'target.json');
    writeFileSync(file, JSON.stringify(value));
    return file;
  }
  function execute(args: string[]): SpawnSyncReturns<string> {
    return spawnSync(
      process.execPath,
      [path.join(skill, 'scripts/cli.mjs'), 'knowledge', ...args],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 15_000,
        env: { PATH: process.env.PATH },
      },
    );
  }
  interface ContextResponse {
    kind: string;
    documentContext: { status: string; documentAt: string };
    items: Array<{ id: string; owner: string; documentAt?: string; title?: string }>;
    contextRules?: Array<{ id: string }>;
    path?: string;
    id?: string;
    needs?: object[];
    total: number;
    next: string;
    offset: number;
    scope?: string;
  }

  function read(args: string[]): ContextResponse {
    const result = execute(args);
    expect(result.status, result.stderr).toBe(0);
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(args[0] === 'find' ? 1024 : 2048);
    expect(result.stdout).not.toMatch(/PRIVATE_ROWS|RAW_QUERY/u);
    return JSON.parse(result.stdout);
  }
  function find(value: unknown, at: string, extra: string[] = []): ContextResponse {
    return read(['find', '--document', target(value), '--at', at, ...extra]);
  }
  function invokeBridge(input: unknown): SpawnSyncReturns<string> {
    return spawnSync(process.execPath, [path.join(bridge, 'scripts/read-knowledge.mjs')], {
      cwd: root,
      encoding: 'utf8',
      input: JSON.stringify(input),
      timeout: 15_000,
      env: { PATH: process.env.PATH },
    });
  }

  beforeAll((): void => {
    cpSync('metriccanvas-authoring/skill/metriccanvas-local-authoring', skill, { recursive: true });
    cpSync('metriccanvas-authoring/mc-content', bridge, { recursive: true });
  });
  afterAll((): void => rmSync(root, { recursive: true, force: true }));

  describe('仓外安装的目标文档知识查询', (): void => {
    it('直接消费整体非法的原始 JSON，按嵌套 Tab 的具体槽位区分格式身份', (): void => {
      const field = find(document(), `${firstTable}/props/columns/0/field/format`);
      expect(field.documentContext).toEqual({
        status: 'resolved',
        documentAt: `${firstTable}/props/columns/0/field/format`,
      });
      expect(field.items).toEqual([{ id: formatId, owner: 'staticFieldBinding' }]);
      expect(field.contextRules).toContainEqual(
        expect.objectContaining({ id: 'rule:table-column-binding-unique' }),
      );
      const exported = find(document(), `${firstTable}/props/toolbar/export/format`);
      expect(exported.items).toEqual([{ id: exportId, owner: 'tableComponent' }]);
      const card = read(['show', '--id', field.items[0].id, '--owner', field.items[0].owner]);
      expect(card).toMatchObject({ id: formatId, owner: 'staticFieldBinding', select: 'card' });
      const placement = read([
        'show',
        '--id',
        exportId,
        '--owner',
        'tableComponent',
        '--select',
        'placement',
      ]);
      expect(placement.path).toBe('tableComponent.props.toolbar.export.format');
    });

    it('Tab 单组件 property 与组件数组项返回同一真实组件定义，而非包装属性', (): void => {
      const raw = document();
      for (const at of [firstTable, secondTable]) {
        const result = find(raw, at);
        expect(result.items).toEqual([
          { id: 'schema:#/definitions/tableComponent', owner: 'tableComponent' },
        ]);
        expect(result.documentContext).toEqual({ status: 'resolved', documentAt: at });
      }
    });

    it('未声明的列外层 format 返回准确父对象，不猜成 field.format', (): void => {
      const at = `${firstTable}/props/columns/0/format`;
      const result = find(document(), at);
      expect(result).toMatchObject({
        status: 'not-found',
        complete: false,
        documentContext: { status: 'not-found', documentAt: at },
        contextAt: `${firstTable}/props/columns/0`,
      });
      expect(result.items).toEqual([
        { id: 'schema:#/definitions/tableColumn', owner: 'tableColumn' },
      ]);
      expect(result.id).toBeUndefined();
    });

    it('重复 id 的第二张表按原始路径读取，不误选第一张表', (): void => {
      const raw = document();
      raw.sections[0].components[0].props.tabs[1].component.type = 'metricCard';
      raw.sections[0].components[0].props.tabs[1].component.props = {};
      const first = find(raw, `${firstTable}/props/columns/0/width`);
      expect(first.items).toEqual([
        { id: 'schema:#/definitions/tableColumn/properties/width', owner: 'tableColumn' },
      ]);
      const second = find(raw, `${secondTable}/props/title`);
      expect(second.items).toEqual([
        {
          id: 'schema:#/definitions/metricCardComponent/properties/props/properties/title',
          owner: 'metricCardComponent',
        },
      ]);
      expect(second.documentContext.documentAt).toBe(`${secondTable}/props/title`);
    });

    it('未知 type 明确要求上下文，候选目录可分页而不选择第一分支', (): void => {
      const raw = document();
      raw.sections[0].components[0].props.tabs[1].component.type = 'unrecognized';
      const result = find(raw, `${secondTable}/props/title`, ['--limit', '1']);
      expect(result).toMatchObject({
        status: 'needs-context',
        complete: false,
        documentContext: { status: 'needs-context', documentAt: `${secondTable}/props/title` },
        contextAt: secondTable,
      });
      expect(result.needs).toContainEqual(
        expect.objectContaining({
          documentAt: `${secondTable}/type`,
          values: expect.arrayContaining(['table', 'metricCard']),
        }),
      );
      expect(result.total).toBeGreaterThan(1);
      expect(result.next).toEqual(expect.any(String));
      expect(result.id).toBeUndefined();
    });

    it.each([
      ['find', '--document'],
      ['find', '--document', 'TARGET', '--at'],
      ['find', '--document', 'TARGET'],
      ['find', '--at', '/sections/0'],
      ['show', '--id', formatId, '--document', 'TARGET', '--at', '/sections/0'],
      ['find', '--document', 'TARGET', '--at', '/sections/-/components'],
      ['find', '--document', 'TARGET', '--at', '/sections/9/components'],
      ['find', '--document', 'TARGET', '--at', `${firstTable}/props/columns/01/width`],
    ])('拒绝错误参数或数组位置 %j', (...args): void => {
      const file = target(document());
      const result = execute(args.map((arg): string => (arg === 'TARGET' ? file : arg)));
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).not.toMatch(/PRIVATE_ROWS|RAW_QUERY/u);
    });

    it('分页游标绑定原始目标内容，即使修改不改变 Schema 候选也拒绝旧游标', (): void => {
      const raw = document();
      const at = firstTable;
      const args = [
        'find',
        '--document',
        target(raw),
        '--at',
        at,
        '--query',
        'title',
        '--limit',
        '1',
      ];
      const initial = read(args);
      expect(initial.total).toBeGreaterThan(1);
      expect(initial.next).toEqual(expect.any(String));
      const continued = read([...args, '--cursor', initial.next]);
      expect(continued.offset).toBe(1);
      raw.repairNote = 'another revision with identical candidate schema';
      target(raw);
      const stale = execute([...args, '--cursor', initial.next]);
      expect(stale.status).toBe(1);
      expect(stale.stderr).toContain('Stale or mismatched query cursor');
    });

    it('无需 at 即可先读安全组件目录，再按范围和类型找准确目标', (): void => {
      const raw = document();
      raw.sections[0].components[0].props.tabs[0].label = '合同归档';
      const file = target(raw);
      const directory = read(['find', '--kind', 'component', '--document', file]);
      expect(directory.kind).toBe('component');
      expect(directory.items.length).toBeGreaterThan(0);
      expect(directory.items[0].documentAt).toBe('/sections/0/components/0');
      const focused = read([
        'find',
        '--kind',
        'component',
        '--document',
        file,
        '--owner',
        'table',
        '--query',
        '合同归档',
        '--at',
        firstTable,
      ]);
      expect(focused.items).toEqual([
        expect.objectContaining({
          componentId: 'duplicate',
          type: 'table',
          documentAt: firstTable,
          tabLabels: ['合同归档'],
          slots: [
            { slot: 'main', source: 'rows', fieldsAt: '/dataSources/rows/fields' },
            { slot: 'compare', source: 'remote', fieldsAt: '/dataSources/remote/fields' },
          ],
        }),
      ]);
      expect(JSON.stringify(focused)).not.toMatch(/pattern|columns|RAW_QUERY|PRIVATE_ROWS/u);
      expect(execute(['find', '--kind', 'component']).status).toBe(1);
    });

    it('从返回示例 id 限定真实模块语义，时间标题先于正文偶然匹配并绑定游标', (): void => {
      const examples = read([
        'find',
        '--kind',
        'example',
        '--owner',
        'table',
        '--query',
        '时间格式',
      ]);
      const id = examples.items[0].id;
      const scoped = read(['find', '--kind', 'semantic', '--example', id, '--query', '时间']);
      expect(scoped).toMatchObject({ kind: 'semantic', example: id });
      expect(scoped.scope).toContain('module-level');
      expect(scoped.items[0].title).toContain('时间');
      expect(
        scoped.items.every(
          (item: { owner: string }): boolean => item.owner === 'field-bindings-and-formats',
        ),
      ).toBe(true);
      const args = ['find', '--kind', 'semantic', '--example', id, '--limit', '1'];
      const first = read(args);
      expect(first.next).toEqual(expect.any(String));
      expect(read([...args, '--cursor', first.next]).offset).toBe(1);
      const changed = execute([
        'find',
        '--kind',
        'semantic',
        '--example',
        'example:table-column-enums',
        '--limit',
        '1',
        '--cursor',
        first.next,
      ]);
      expect(changed.status).toBe(1);
      expect(changed.stderr).toContain('Stale or mismatched query cursor');
      const mc = invokeBridge({ command: 'find', kind: 'semantic', example: id, query: '时间' });
      expect(mc.status, mc.stderr).toBe(0);
      expect(JSON.parse(mc.stdout)).toEqual(scoped);
    });

    it.each([
      ['find', '--example', 'example:table-time-format'],
      ['find', '--kind', 'schema', '--example', 'example:table-time-format'],
      ['show', '--id', 'semantic:table:0', '--example', 'example:table-time-format'],
      ['find', '--kind', 'semantic', '--example', 'example:missing'],
      [
        'find',
        '--kind',
        'semantic',
        '--example',
        'example:table-time-format',
        '--document',
        'TARGET',
        '--at',
        '',
      ],
    ])('拒绝错误的 semantic --example 组合 %j', (...args): void => {
      const file = target(document());
      const result = execute(args.map((arg): string => (arg === 'TARGET' ? file : arg)));
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
    });

    it('独立复制的 MC JSON bridge 接受同一 raw 文档并返回相同规范身份', (): void => {
      const raw = document();
      const at = `${firstTable}/props/columns/0/field/format`;
      const local = find(raw, at);
      const result = invokeBridge({ command: 'find', document: raw, at });
      expect(result.status, result.stderr).toBe(0);
      expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(1024);
      expect(result.stdout).not.toMatch(/PRIVATE_ROWS|RAW_QUERY/u);
      expect(JSON.parse(result.stdout)).toEqual(local);
      const rejected = invokeBridge({ command: 'show', document: raw, id: formatId });
      expect(rejected.status).toBe(1);
      expect(rejected.stdout).toBe('');
    });
  });
});

describe('local-authoring-continuation-cli', (): void => {
  const root = mkdtempSync(path.join(tmpdir(), 'authoring-continuation-'));
  const install = path.join(root, 'skill');
  const script = path.join(install, 'scripts/cli.mjs');
  const baselineScript = path.join(install, 'scripts/baseline-read-knowledge.mjs');
  const target = path.join(root, 'input page.json');
  const at = '/sections/10/components/3/props/columns/1/field';
  const base = [
    'resolve',
    '--document',
    target,
    '--at',
    at,
    '--aspect',
    'numeric-format',
    '--limit',
    '1',
  ];
  function execute(args: string[], entry = script): SpawnSyncReturns<string> {
    const fullArgs = entry === script ? ['knowledge', ...args] : args;
    return spawnSync(process.execPath, [entry, ...fullArgs], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15_000,
    });
  }
  function read(args: string[]): { next: string; items: object[] } {
    const result = execute(args);
    expect(result.status, result.stderr).toBe(0);
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(8192);
    return JSON.parse(result.stdout);
  }
  function resetPage(): void {
    cpSync('pages/capabilities/data/data-formats-and-compute.json', target);
  }
  beforeAll(async (): Promise<void> => {
    cpSync('metriccanvas-authoring/skill/metriccanvas-local-authoring', install, {
      recursive: true,
    });
    // Exercise this source revision without modifying any distributed bundle.
    await build({
      entryPoints: ['tools/scripts/local-authoring/local-authoring-knowledge-reader.ts'],
      outfile: baselineScript,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      logLevel: 'silent',
    });
  });
  afterAll((): void => rmSync(root, { recursive: true, force: true }));

  describe('知识CLI的命令帮助与续读兼容', (): void => {
    it.each(['resolve', 'find', 'show', 'list'])(
      '%s --help无需页面参数或知识包即可读取',
      (command): void => {
        const emptyInstall = path.join(root, 'without-knowledge');
        mkdirSync(path.join(emptyInstall, 'scripts'), { recursive: true });
        cpSync(path.join(install, 'scripts'), path.join(emptyInstall, 'scripts'), {
          recursive: true,
        });
        const entry = path.join(emptyInstall, 'scripts/cli.mjs');
        const result = execute(['knowledge', command, '--help'], entry);
        expect(result.status, result.stderr).toBe(0);
        const help: { commands: string[]; continuation: string } = JSON.parse(result.stdout);
        expect(help.commands.length).toBeGreaterThan(0);
        expect(help.commands.every((usage: string): boolean => usage.startsWith(`${command} `))).toBe(true);
        expect(help.continuation).toContain('--cursor');
        expect(help.continuation).toContain('--next');
      },
    );

    it('正常数值读取逐页字节不增加，完整读取次数保持不变', (): void => {
      resetPage();
      const args = base.slice(0, -2);
      let next: string | undefined;
      let pages = 0;
      do {
        const request = [...args, ...(next ? ['--cursor', next] : [])];
        const baseline = execute(request, baselineScript);
        const current = execute(request);
        expect(current.status, current.stderr).toBe(0);
        expect(baseline.status, baseline.stderr).toBe(0);
        expect(current.stdout).toBe(baseline.stdout);
        expect(Buffer.byteLength(current.stdout)).toBeLessThanOrEqual(8192);
        next = JSON.parse(current.stdout).next;
        pages++;
        expect(pages).toBeLessThan(30);
      } while (next);
      expect(pages).toBeGreaterThan(0);
    });

    it('next别名与cursor生成逐字相同续页，不改变规范化后的请求身份', (): void => {
      resetPage();
      const first = read(base);
      expect(first.next).toEqual(expect.any(String));
      const cursor = execute([...base, '--cursor', first.next]);
      const alias = execute([...base, '--next', first.next]);
      expect(alias.status, alias.stderr).toBe(0);
      expect(alias.stdout).toBe(cursor.stdout);
      const second: { next: string } = JSON.parse(alias.stdout);
      expect(second.next).toEqual(expect.any(String));
      expect(execute([...base, '--next', second.next]).stdout).toBe(
        execute([...base, '--cursor', second.next]).stdout,
      );
    });

    it('别名仍绑定页面内容和读取参数，不能绕过过期或串用检查', (): void => {
      resetPage();
      const first = read(base);
      const differentAspect = [...base];
      differentAspect[differentAspect.indexOf('numeric-format')] = 'signed-number';
      const mismatch = execute([...differentAspect, '--next', first.next]);
      expect(mismatch.status).toBe(1);
      expect(mismatch.stderr).toContain('Stale or mismatched');
      const page: { title?: string } = JSON.parse(readFileSync(target, 'utf8'));
      page.title = 'changed input identity';
      writeFileSync(target, JSON.stringify(page));
      const stale = execute([...base, '--next', first.next]);
      expect(stale.status).toBe(1);
      expect(stale.stderr).toContain('Stale or mismatched');
    });

    it('同时提供next和cursor拒绝歧义，空next和未知命令帮助保持调用错误', (): void => {
      resetPage();
      const first = read(base);
      expect(execute([...base, '--next', first.next, '--cursor', first.next]).status).toBe(1);
      expect(execute([...base, '--cursor', first.next, '--next', first.next]).status).toBe(1);
      expect(execute([...base, '--next']).status).toBe(1);
      expect(execute(['unknown', '--help']).status).toBe(1);
    });
  });
});

describe('local-authoring-contract-cli', (): void => {
  const root = mkdtempSync(path.join(tmpdir(), 'authoring-contract-installed-'));
  const skill = path.join(root, 'skill');
  const bridge = path.join(root, 'mc');
  const target = path.join(root, 'page.json');
  const at = '/sections/10/components/3/props/columns/1/field';
  function execute(args: string[]): SpawnSyncReturns<string> {
    return spawnSync(
      process.execPath,
      [path.join(skill, 'scripts/cli.mjs'), 'knowledge', ...args],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 15_000,
        env: { PATH: process.env.PATH },
      },
    );
  }
  function resolve(extra: string[] = []): {
    kind: string;
    coverage: string;
    items: object[];
    next?: string;
  } {
    const result = execute([
      'resolve',
      '--document',
      target,
      '--at',
      at,
      '--aspect',
      'numeric-format',
      ...extra,
    ]);
    expect(result.status, result.stderr).toBe(0);
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(8192);
    expect(result.stdout).not.toContain('PRIVATE_UNRELATED_');
    return JSON.parse(result.stdout);
  }
  function allItems(limit: string): unknown[] {
    const items: unknown[] = [];
    let next: string | undefined;
    do {
      const result = resolve(['--limit', limit, ...(next ? ['--cursor', next] : [])]);
      items.push(...result.items);
      next = result.next;
    } while (next);
    return items;
  }
  interface ContractPage {
    sections: Array<{ components: Array<{ props: { toolbar?: { export: { format: string } } } }> }>;
    dataSources: Record<string, { source: { type: string; rows: Array<{ payload: string }> } }>;
  }

  function original(): ContractPage {
    return JSON.parse(
      readFileSync('pages/capabilities/data/data-formats-and-compute.json', 'utf8'),
    );
  }
  function save(value: unknown): void {
    writeFileSync(target, JSON.stringify(value));
  }
  beforeAll((): void => {
    cpSync('metriccanvas-authoring/skill/metriccanvas-local-authoring', skill, { recursive: true });
    cpSync('metriccanvas-authoring/mc-content', bridge, { recursive: true });
  });
  afterAll((): void => rmSync(root, { recursive: true, force: true }));

  describe('仓外安装的目标关联契约', (): void => {
    it('真实数字字段一次到达结构和原文；不要求先检索示例', (): void => {
      save(original());
      const result = resolve();
      expect(result.kind).toBe('contract');
      expect(result.coverage).toBe('registered');
      expect(JSON.stringify(result)).toContain('percent-1');
      expect(JSON.stringify(allItems('30'))).toContain('小数末尾零');
      expect(JSON.stringify(result)).toContain('missingText');
    });

    it('同名导出format不冒充字段格式，未登记返回缺口', (): void => {
      const page = original();
      page.sections[10].components[3].props.toolbar = { export: { format: 'xlsx' } };
      save(page);
      const result = execute([
        'resolve',
        '--document',
        target,
        '--at',
        '/sections/10/components/3/props/toolbar/export/format',
        '--aspect',
        'numeric-format',
      ]);
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout).coverage).not.toBe('registered');
      expect(result.stdout).not.toContain('小数末尾零');
    });

    it('大无关载荷不会进入输出；同输入原文分页精确重建，变更后游标失效', (): void => {
      const page = original();
      save(page);
      const full = allItems('30');
      expect(allItems('1')).toEqual(full);
      const first = resolve(['--limit', '1']);
      expect(first.next).toEqual(expect.any(String));
      if (!first.next) {
        throw new Error('Missing first contract cursor');
      }
      page.dataSources.unrelated = {
        source: { type: 'inline', rows: [{ payload: 'PRIVATE_UNRELATED_'.repeat(20_000) }] },
      };
      save(page);
      expect(allItems('30')).toEqual(full);
      const stale = execute([
        'resolve',
        '--document',
        target,
        '--at',
        at,
        '--aspect',
        'numeric-format',
        '--limit',
        '1',
        '--cursor',
        first.next,
      ]);
      expect(stale.status).toBe(1);
      expect(stale.stderr).toContain('Stale');
    });

    it('MC与local消费同一关联，且源页面字节不变', (): void => {
      const page = original();
      save(page);
      const before = readFileSync(target, 'utf8');
      const local = resolve();
      const result = spawnSync(
        process.execPath,
        [path.join(bridge, 'scripts/read-knowledge.mjs')],
        {
          cwd: root,
          encoding: 'utf8',
          input: JSON.stringify({
            command: 'resolve',
            document: page,
            at,
            aspect: 'numeric-format',
          }),
          timeout: 15_000,
        },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(local);
      expect(readFileSync(target, 'utf8')).toBe(before);
    });

    it.each([
      ['resolve'],
      ['resolve', '--at', at, '--aspect', 'numeric-format'],
      ['resolve', '--document', target, '--at', at, '--aspect', 'unknown'],
      [
        'resolve',
        '--document',
        target,
        '--at',
        at,
        '--aspect',
        'numeric-format',
        '--select',
        'shape',
      ],
      ['find', '--document', target, '--at', at, '--aspect', 'numeric-format'],
    ])('拒绝错误请求 %j', (...args): void => {
      save(original());
      expect(execute(args).status).toBe(1);
    });
  });
});

describe('local-authoring-query-cli', (): void => {
  const install = mkdtempSync(path.join(tmpdir(), 'authoring-query-cli-'));
  const source = 'metriccanvas-authoring/skill/metriccanvas-local-authoring';
  const execute = (args: string[]): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, [path.join(install, 'scripts/cli.mjs'), 'knowledge', ...args], {
      cwd: tmpdir(),
      encoding: 'utf8',
      timeout: 15_000,
      env: { PATH: process.env.PATH },
    });
  interface KnowledgeViews {
    outline: { items: Array<{ type: string; path: string }> };
    snippet: {
      value: { field: { format: { type: string; pattern: string } } };
      contextRules: Array<{ id: string }>;
    };
    dependencies: {
      items: Array<{ kind: string; field: string }>;
      complete: boolean;
      dependenciesResolved: string;
    };
    placement: { path: string; parentRequired: string[]; contextRules: Array<{ id: string }> };
    shape: { items: Array<{ kind: string }> };
    text: { items: Array<{ text: string }> };
  }
  type KnowledgeResponse<A extends string[]> = A extends ['find', '--kind', 'schema', ...string[]]
    ? { items: Array<{ id: string; path: string; owner: string }> }
    : A extends ['find', ...string[]]
      ? { items: Array<{ id: string }> }
      : A extends ['show', '--id', string, '--select', infer V extends keyof KnowledgeViews, ...string[]]
        ? KnowledgeViews[V]
        : A extends ['show', '--id', string, '--owner', string, '--select', infer V extends keyof KnowledgeViews]
          ? KnowledgeViews[V]
          : never;

  function read<const A extends string[]>(args: A): KnowledgeResponse<A> {
    const result = execute(args);
    expect(result.status, result.stderr).toBe(0);
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(args[0] === 'find' ? 1024 : 2048);
    return JSON.parse(result.stdout);
  }
  beforeAll((): void => cpSync(source, install, { recursive: true }));
  afterAll((): void => rmSync(install, { recursive: true, force: true }));

  describe('installed knowledge workflow', (): void => {
    it('finds a time example then reads only its precise format and required field contract', (): void => {
      const result = read(['find', '--kind', 'example', '--owner', 'table', '--query', '时间格式']);
      const id = result.items[0].id;
      const outline = read(['show', '--id', id, '--select', 'outline']);
      const table = outline.items.find((item: { type: string }): boolean => item.type === 'table');
      if (!table) {
        throw new Error('Missing table in example outline');
      }
      const at = `${table.path}/props/columns/1`;
      const snippet = read(['show', '--id', id, '--select', 'snippet', '--at', at]);
      expect(snippet.value.field.format).toEqual({ type: 'time', pattern: 'YYYY-MM-DD HH:mm:ss' });
      expect(snippet.contextRules).toContainEqual({
        id: 'rule:table-column-binding-unique',
        description: '表格列字段绑定不重复',
      });
      const dependencies = read(['show', '--id', id, '--select', 'dependencies', '--at', at]);
      expect(
        dependencies.items.some(
          (item: { kind: string; field: string }): boolean =>
            item.kind === 'field' && item.field === 'createdAt',
        ),
      ).toBe(true);
      expect(dependencies.complete).toBe(true);
      expect(dependencies.dependenciesResolved).toBe('not-assessed');
      expect(JSON.stringify(dependencies)).not.toContain('2026-11-09T18:30:00Z');
    });

    it('resolves tableColumn.field.format without the unrelated export.format', (): void => {
      const found = read([
        'find',
        '--kind',
        'schema',
        '--owner',
        'tableColumn',
        '--query',
        'format',
      ]);
      const field = found.items.find(
        (item: { path: string }): boolean => item.path === 'tableColumn.field.format',
      );
      expect(field).toBeDefined();
      if (!field) {
        throw new Error('Missing tableColumn.field.format in schema search');
      }
      const placement = read([
        'show',
        '--id',
        field.id,
        '--owner',
        field.owner,
        '--select',
        'placement',
      ]);
      expect(placement.path).toBe('tableColumn.field.format');
      expect(placement.parentRequired).toEqual(['field']);
      expect(
        placement.contextRules.some(
          (item: { id: string }): boolean => item.id === 'rule:table-column-binding-unique',
        ),
      ).toBe(true);
      const shape = read(['show', '--id', field.id, '--owner', field.owner, '--select', 'shape']);
      expect(shape.items.some((item: { kind: string }): boolean => item.kind === 'branch')).toBe(true);
    });

    it('discovers and reads time semantics even when old topic headings omit them', (): void => {
      const found = read(['find', '--kind', 'semantic', '--query', 'UTC+8']);
      expect(found.items.length).toBeGreaterThan(0);
      const text = read(['show', '--id', found.items[0].id, '--select', 'text']);
      expect(text.items.some((item: { text: string }): boolean => item.text.includes('UTC+8'))).toBe(true);
    });

    it('rejects wrong parameters and detects altered example content before exposing it', (): void => {
      for (const args of [
        ['find', '--select', 'shape'],
        ['find', '--limit', '0'],
        ['show', '--id', 'example:missing'],
        ['find', '--unknown', 'value'],
      ]) {
        expect(execute(args).status).toBe(1);
      }
      const file = path.join(install, 'references/page-metadata/examples/table-time-format.json');
      const original = readFileSync(file, 'utf8');
      writeFileSync(file, `${original} `);
      try {
        const result = execute([
          'show',
          '--id',
          'example:table-time-format',
          '--select',
          'outline',
        ]);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain('hash mismatch');
      } finally {
        writeFileSync(file, original);
      }
    });

    it('shares bounded queries with the MC bridge while preserving its legacy pointer interface', (): void => {
      const bridge = 'metriccanvas-authoring/mc-content/scripts/read-knowledge.mjs';
      const invoke = (input: unknown): SpawnSyncReturns<string> =>
        spawnSync(process.execPath, [bridge], {
          encoding: 'utf8',
          input: JSON.stringify(input),
          timeout: 15_000,
        });
      const found = invoke({ command: 'find', kind: 'example', owner: 'table', query: '时间格式' });
      expect(found.status, found.stderr).toBe(0);
      expect(Buffer.byteLength(found.stdout)).toBeLessThanOrEqual(1024);
      expect(JSON.parse(found.stdout).items[0].id).toBe('example:table-time-format');
      const legacy = invoke({ pointers: ['#/definitions/staticFieldBinding'] });
      expect(legacy.status, legacy.stderr).toBe(0);
      expect(
        JSON.parse(legacy.stdout).nodes.some(
          (node: { pointer: string }): boolean => node.pointer === '#/definitions/staticFieldBinding',
        ),
      ).toBe(true);
      expect(invoke({ command: 'find', kind: 'example', limit: 0 }).status).toBe(1);
    });
  });
});

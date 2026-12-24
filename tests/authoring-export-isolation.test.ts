import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = process.cwd();
const isolated = mkdtempSync(path.join(tmpdir(), 'metriccanvas-contract-export-'));
const scenarioTimeout = 90_000;
const versionedFiles = ['contracts/metriccanvas/manifest.json'];

afterAll((): void => {
  rmSync(isolated, { recursive: true, force: true });
});

type OutputMap = Map<string, string>;

interface ExportOutcome {
  status: number;
  stdout: string;
  stderr: string;
}

interface LocksModule {
  writeOutputs: (
    productOutputs: OutputMap,
    authoringOutputs: OutputMap,
    interfaceOutputs: OutputMap,
  ) => Promise<void>;
  assertCurrent: (
    productOutputs: OutputMap,
    authoringOutputs: OutputMap,
    interfaceOutputs: OutputMap,
    precomputed?: PrecomputedBaseline,
  ) => Promise<void>;
}

interface PrecomputedBaseline {
  skills: unknown[];
}

interface IsolatedBaseline {
  locks: LocksModule;
  authoring: { buildAuthoringOutputs: () => Promise<OutputMap> };
  productOutputs: OutputMap;
  authoringOutputs: OutputMap;
  interfaceOutputs: OutputMap;
  precomputed: PrecomputedBaseline;
}

let baseline: IsolatedBaseline | undefined;

async function loadIsolatedBaseline(): Promise<IsolatedBaseline> {
  if (baseline) {
    return baseline;
  }
  const from = (relative: string): string => path.join(isolated, relative);
  const [productMod, authoringMod, locksMod, skillMod] = await Promise.all([
    import(from('tools/scripts/authoring-contracts/product-outputs.ts')),
    import(from('tools/scripts/authoring-contracts/authoring-outputs.ts')),
    import(from('tools/scripts/authoring-contracts/locks-and-drift.ts')),
    import(from('tools/scripts/authoring-contracts/skill-projections.ts')),
  ]);
  const productOutputs: OutputMap = await productMod.buildProductOutputs();
  const authoringOutputs: OutputMap = await authoringMod.buildAuthoringOutputs();
  const interfaceOutputs: OutputMap = await productMod.buildInterfaceOutputs();
  const skills: unknown[] = await skillMod.buildSkillProjections(productOutputs);
  baseline = {
    locks: locksMod as LocksModule,
    authoring: authoringMod as { buildAuthoringOutputs: () => Promise<OutputMap> },
    productOutputs,
    authoringOutputs,
    interfaceOutputs,
    precomputed: { skills },
  };
  return baseline;
}

async function runInProcess(
  mode: 'check' | 'write',
  cwd = isolated,
  usePrecomputed = false,
): Promise<ExportOutcome> {
  const base = await loadIsolatedBaseline();
  const lockFile = path.join(cwd, 'tools/scripts/authoring-contracts/locks-and-drift.ts');
  const locks = cwd === isolated ? base.locks : ((await import(lockFile)) as LocksModule);
  const counts = (): string =>
    `${base.productOutputs.size} product, ${base.authoringOutputs.size} authoring, ${base.interfaceOutputs.size} interface files`;
  try {
    if (mode === 'write') {
      await locks.writeOutputs(base.productOutputs, base.authoringOutputs, base.interfaceOutputs);
      return {
        status: 0,
        stdout: `exported authoring contracts (${counts()})\n`,
        stderr: '',
      };
    }
    await locks.assertCurrent(
      base.productOutputs,
      base.authoringOutputs,
      base.interfaceOutputs,
      usePrecomputed ? base.precomputed : undefined,
    );
    return {
      status: 0,
      stdout: `authoring contract export current (${counts()})\n`,
      stderr: '',
    };
  } catch (error) {
    return {
      status: 1,
      stdout: '',
      stderr: error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
    };
  }
}

function runExport(args = ['--check'], cwd = isolated): SpawnSyncReturns<string> {
  return spawnSync(
    process.execPath,
    ['--import', 'tsx', 'tools/scripts/export-authoring-contracts.ts', ...args],
    {
      cwd,
      encoding: 'utf8',
      timeout: scenarioTimeout,
    },
  );
}

async function withChangedFile(
  relative: string,
  content: string,
  verify: () => void | Promise<void>,
  cwd = isolated,
): Promise<void> {
  const file = path.join(cwd, relative);
  const original = readFileSync(file);
  try {
    writeFileSync(file, content);
    await verify();
  } finally {
    writeFileSync(file, original);
  }
}

describe.sequential('当前契约检查无需旧服务源码', (): void => {
  beforeAll(async (): Promise<void> => {
    for (const relative of [
      'tools/scripts',
      'tools/authoring-governance',
      'docs/page-metadata',
      'pages',
      'service',
      'tools/fixtures/legacy-contracts',
      'packages/page',
      'packages/engine/widgets/src/components/map-chart/maps/china.json',
      'packages/engine/widgets/src/components/map-chart/maps/world.json',
      'contracts',
      'metriccanvas-authoring',
    ]) {
      mkdirSync(path.dirname(path.join(isolated, relative)), { recursive: true });
      cpSync(path.join(root, relative), path.join(isolated, relative), {
        recursive: true,
        filter: (source): boolean =>
          !['node_modules', '__pycache__', '.venv', 'venv', 'local-runs'].includes(
            path.basename(source),
          ),
      });
    }
    const referenceMap = JSON.parse(
      readFileSync(path.join(root, 'docs/page-metadata/reference-map.json'), 'utf8'),
    ) as { modules: Record<string, { sources: string[] }> };
    for (const relative of new Set(
      Object.values(referenceMap.modules).flatMap((module): string[] => module.sources),
    )) {
      mkdirSync(path.dirname(path.join(isolated, relative)), { recursive: true });
      cpSync(path.join(root, relative), path.join(isolated, relative));
    }
    mkdirSync(path.join(isolated, 'docs'), { recursive: true });
    for (const relative of [
      'docs/schema-metadata.schema.json',
      'docs/schema-metadata.md',
      'docs/examples/schema-metadata.example.json',
      'docs/agents/page-diagnostic-handoff.md',
      'pnpm-lock.yaml',
      'package.json',
      'tsconfig.base.json',
    ]) {
      mkdirSync(path.dirname(path.join(isolated, relative)), { recursive: true });
      cpSync(path.join(root, relative), path.join(isolated, relative));
    }
    symlinkSync(path.join(root, 'node_modules'), path.join(isolated, 'node_modules'), 'dir');
    symlinkSync(
      path.join(root, 'packages/page/node_modules'),
      path.join(isolated, 'packages/page/node_modules'),
      'dir',
    );
    await loadIsolatedBaseline();
  }, scenarioTimeout);

  it(
    '修改根 package.json 或普通页面不触发契约锁漂移',
    async (): Promise<void> => {
      const originalPkg = readFileSync(path.join(isolated, 'package.json'), 'utf8');
      const pkg = JSON.parse(originalPkg) as { scripts?: Record<string, string> };
      const updatedPkg = JSON.stringify(
        { ...pkg, scripts: { ...pkg.scripts, 'noop:probe': 'echo ok' } },
        null,
        2,
      );
      await withChangedFile('package.json', `${updatedPkg}\n`, async (): Promise<void> => {
        const checked = await runInProcess('check', isolated, false);
        expect(checked.status, checked.stderr).toBe(0);
      });
    },
    scenarioTimeout,
  );

  it(
    '无旧链时可运行',
    (): void => {
      for (const relative of ['packages/server', 'apps', 'metriccanvas-page-assets']) {
        expect(existsSync(path.join(isolated, relative))).toBe(false);
      }
      const clean = runExport();
      expect(clean.stderr, clean.stderr).toBe('');
      expect(clean.status).toBe(0);
      expect(clean.stdout).toContain('authoring contract export current');
    },
    scenarioTimeout,
  );

  it(
    '拒绝冻结历史向量篡改',
    async (): Promise<void> => {
      await withChangedFile(
        'tools/fixtures/legacy-contracts/build-page-conformance.json',
        '{}\n',
        async (): Promise<void> => {
          const base = await loadIsolatedBaseline();
          await expect(base.authoring.buildAuthoringOutputs()).rejects.toThrow(
            'Frozen legacy vector changed',
          );
        },
      );
    },
    scenarioTimeout,
  );

  it(
    '拒绝参考手册作者漂移',
    async (): Promise<void> => {
      await withChangedFile(
        'docs/page-metadata/components/gauge.md',
        '# changed reference\n',
        (): void => {
          const result = runExport();
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain('page/reference/components/gauge.md');
        },
      );
    },
    scenarioTimeout,
  );

  it(
    '拒绝产品页面 Schema 漂移',
    async (): Promise<void> => {
      await withChangedFile(
        'contracts/metriccanvas/page/schema.json',
        '{}\n',
        async (): Promise<void> => {
          const result = await runInProcess('check', isolated, true);
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain('contracts/metriccanvas/page/schema.json');
        },
      );
    },
    scenarioTimeout,
  );

  it(
    '拒绝镜像聚合指纹锁漂移',
    async (): Promise<void> => {
      await withChangedFile(
        'contracts/authoring-mirrors.lock.json',
        '{}\n',
        async (): Promise<void> => {
          const result = await runInProcess('check', isolated, true);
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain('contracts/authoring-mirrors.lock.json');
        },
      );
    },
    scenarioTimeout,
  );

  it.each(versionedFiles)(
    '拒绝产品版本漂移：%s',
    async (file): Promise<void> => {
      const pageManifest: typeof import('../packages/page/package.json') = JSON.parse(
        readFileSync(path.join(isolated, 'packages/page/package.json'), 'utf8'),
      );
      const manifest: { productContractVersion: string } = JSON.parse(
        readFileSync(path.join(isolated, file), 'utf8'),
      );
      await withChangedFile(
        file,
        JSON.stringify({ ...manifest, productContractVersion: '9.9.9' }),
        async (): Promise<void> => {
          const result = await runInProcess('check', isolated, true);
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain(
            `${file}: productContractVersion=9.9.9; @metriccanvas/page version=${pageManifest.version}`,
          );
        },
      );
    },
    scenarioTimeout,
  );

  it.each([
    'references/page-metadata/schema.json',
    'references/knowledge.json',
    'references/page-patterns/dashboard-detail.json',
    'scripts/cli.mjs',
    'references/authoring-knowledge/model.json',
    'references/governed/mc-content.md',
  ])(
    '拒绝独立本地 Skill 生成内容漂移：%s',
    async (file): Promise<void> => {
      const relative = `metriccanvas-authoring/skill/metriccanvas-local-authoring/${file}`;
      await withChangedFile(
        relative,
        `${readFileSync(path.join(isolated, relative), 'utf8')}\nchanged generated content\n`,
        async (): Promise<void> => {
          const result = await runInProcess('check', isolated, true);
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain(`skill/metriccanvas-local-authoring/${file}`);
        },
      );
    },
    scenarioTimeout,
  );

  it(
    '生成器保留作者参考且只清理生成子树',
    async (): Promise<void> => {
      const folder = mkdtempSync(path.join(tmpdir(), 'metriccanvas-ownership-'));
      try {
        cpSync(isolated, folder, { recursive: true, verbatimSymlinks: true });
        const localAuthored = path.join(
          folder,
          'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/local-workflow.md',
        );
        const localOriginal = readFileSync(localAuthored, 'utf8');
        writeFileSync(localAuthored, `${localOriginal}\nLocal authored extension\n`);
        const staleTopic = path.join(
          folder,
          'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/authoring-knowledge/stale.json',
        );
        writeFileSync(staleTopic, '{}\n');
        const result = await runInProcess('write', folder);
        expect(result.status, result.stderr).toBe(0);
        expect(readFileSync(localAuthored, 'utf8')).toBe(
          `${localOriginal}\nLocal authored extension\n`,
        );
        expect(existsSync(staleTopic)).toBe(false);
        expect((await runInProcess('check', folder)).status).toBe(0);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    scenarioTimeout * 2,
  );

  it(
    '包版本变更后拒绝旧导出并可重新生成',
    async (): Promise<void> => {
      const regenerationRoot = mkdtempSync(
        path.join(tmpdir(), 'metriccanvas-contract-regeneration-'),
      );
      try {
        cpSync(isolated, regenerationRoot, { recursive: true, verbatimSymlinks: true });
        const pageManifest: typeof import('../packages/page/package.json') = JSON.parse(
          readFileSync(path.join(regenerationRoot, 'packages/page/package.json'), 'utf8'),
        );
        await withChangedFile(
          'packages/page/package.json',
          JSON.stringify({ ...pageManifest, version: '9.9.9' }),
          (): void => {
            const stale = runExport(['--check'], regenerationRoot);
            expect(stale.status).not.toBe(0);
            expect(stale.stderr).toContain(
              `productContractVersion=${pageManifest.version}; @metriccanvas/page version=9.9.9`,
            );
            const regenerated = runExport([], regenerationRoot);
            expect(regenerated.stderr, regenerated.stderr).toBe('');
            expect(regenerated.status).toBe(0);
            for (const file of versionedFiles) {
              expect(
                JSON.parse(readFileSync(path.join(regenerationRoot, file), 'utf8'))
                  .productContractVersion,
              ).toBe('9.9.9');
            }
          },
          regenerationRoot,
        );
      } finally {
        rmSync(regenerationRoot, { recursive: true, force: true });
      }
    },
    scenarioTimeout * 2,
  );

  it(
    '结构不变的语义修复使旧导出失效，重新生成后本地 Skill 同源更新',
    (): void => {
      const folder = mkdtempSync(path.join(tmpdir(), 'metriccanvas-semantic-change-'));
      try {
        cpSync(isolated, folder, { recursive: true, verbatimSymlinks: true });
        const source = path.join(folder, 'docs/page-metadata/components/table.md');
        const marker = 'MC semantic-only source mutation.';
        writeFileSync(
          source,
          readFileSync(source, 'utf8').replace(/# .+\n/, `$&\n${marker}\n`),
        );
        expect(runExport(['--check'], folder).status).not.toBe(0);
        expect(runExport([], folder).status).toBe(0);
        expect(
          readFileSync(
            path.join(
              folder,
              'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/page-metadata/components/table.md',
            ),
            'utf8',
          ),
        ).toContain(marker);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    scenarioTimeout * 2,
  );
});

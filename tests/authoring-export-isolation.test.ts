import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash } from 'node:crypto';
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
import { requiredFixture } from './fixtures/required-fixture';
import { resolveMetricCanvasPython } from '../tools/scripts/resolve-python.mjs';

interface ReleaseManifest {
  alignedWith: { pageSchemaVersion: string };
  contentSha256: string;
}
interface ReleaseReference {
  fieldNotes: Record<string, string>;
  enumNotes: Record<string, string>;
}

const root = process.cwd();
const resolvedPython = resolveMetricCanvasPython(root);
const previousPythonEnv = process.env.METRICCANVAS_PYTHON;
const isolated = mkdtempSync(path.join(tmpdir(), 'metriccanvas-contract-export-'));
// Cold CI generation now builds the complete MC package and registered tool graph.
// Scope this build deadline here; page checking and migration budgets are separate.
const scenarioTimeout = 90_000;
const versionedFiles = [
  'contracts/metriccanvas/manifest.json',
  'metriccanvas-authoring/contract-snapshot/manifest.json',
  'metriccanvas-authoring/contract-lock.json',
];
afterAll((): void => {
  if (previousPythonEnv === undefined) {
    delete process.env.METRICCANVAS_PYTHON;
  } else {
    process.env.METRICCANVAS_PYTHON = previousPythonEnv;
  }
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
  mcOutputs: OutputMap;
  platformFacts: OutputMap;
  bridgeOutputs: OutputMap;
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
  process.env.METRICCANVAS_PYTHON = resolvedPython;
  const from = (relative: string): string => path.join(isolated, relative);
  const [productMod, authoringMod, locksMod, skillMod, mcMod, localMod, sharedMod] =
    await Promise.all([
      import(from('tools/scripts/authoring-contracts/product-outputs.ts')),
      import(from('tools/scripts/authoring-contracts/authoring-outputs.ts')),
      import(from('tools/scripts/authoring-contracts/locks-and-drift.ts')),
      import(from('tools/scripts/authoring-contracts/skill-projections.ts')),
      import(from('tools/scripts/mc-content/mc-content.ts')),
      import(from('tools/scripts/local-authoring/local-authoring-projection.ts')),
      import(from('tools/scripts/authoring-contracts/shared.ts')),
    ]);
  const productOutputs: OutputMap = await productMod.buildProductOutputs();
  const authoringOutputs: OutputMap = await authoringMod.buildAuthoringOutputs();
  const interfaceOutputs: OutputMap = await productMod.buildInterfaceOutputs();
  const skills: unknown[] = await skillMod.buildSkillProjections(productOutputs);
  const mcOutputs: OutputMap = await mcMod.mcContentOutputs(sharedMod.repoRoot, {
    product: productOutputs,
    authoring: authoringOutputs,
    lock: sharedMod.buildContractLock(productOutputs, authoringOutputs),
  });
  const platformFacts: OutputMap = await mcMod.mcPlatformFacts(sharedMod.repoRoot);
  const bridgeOutputs: OutputMap = await localMod.localValidatorOutputs(
    sharedMod.repoRoot,
    'tools/scripts/page-validation-bridge.ts',
    'scripts/page-validation-bridge.mjs',
  );
  baseline = {
    locks: locksMod as LocksModule,
    authoring: authoringMod as { buildAuthoringOutputs: () => Promise<OutputMap> },
    productOutputs,
    authoringOutputs,
    interfaceOutputs,
    precomputed: { skills, mcOutputs, platformFacts, bridgeOutputs },
  };
  return baseline;
}

async function runInProcess(
  mode: 'check' | 'write',
  cwd = isolated,
  usePrecomputed = false,
): Promise<ExportOutcome> {
  process.env.METRICCANVAS_PYTHON = resolvedPython;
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
      env: { ...process.env, METRICCANVAS_PYTHON: resolvedPython },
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

it('完整 Bundle 来源锁文件不超过 1 MB', (): void => {
  const lock = readFileSync(path.join(root, 'metriccanvas-authoring/bundle.lock.json'));
  expect(lock.byteLength).toBeLessThanOrEqual(1_000_000);
  const index = JSON.parse(lock.toString()) as { groups: Array<{ file: string }> };
  for (const group of index.groups) {
    expect(
      readFileSync(path.join(root, 'metriccanvas-authoring', group.file)).byteLength,
    ).toBeLessThanOrEqual(1_000_000);
  }
});

describe.sequential('当前契约检查无需旧服务源码', (): void => {
  beforeAll(async (): Promise<void> => {
    for (const relative of [
      'tools/scripts',
      'tools/mc-content',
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
    // 复用已安装工具和 page 的第三方依赖；旧 workspace 源码不复制。
    symlinkSync(path.join(root, 'node_modules'), path.join(isolated, 'node_modules'), 'dir');
    symlinkSync(
      path.join(root, 'packages/page/node_modules'),
      path.join(isolated, 'packages/page/node_modules'),
      'dir',
    );
    await loadIsolatedBaseline();
  }, scenarioTimeout);

  it(
    '构建来源摘要保留二进制原字节',
    async (): Promise<void> => {
      const folder = mkdtempSync(path.join(tmpdir(), 'metriccanvas-binary-source-'));
      try {
        cpSync(isolated, folder, { recursive: true, verbatimSymlinks: true });
        const relative = 'packages/page/src/mc-source-identity-probe.bin';
        const bytes = Buffer.from([0xff, 0xfe, 0x80, 0x00, 0x0d, 0x0a]);
        writeFileSync(path.join(folder, relative), bytes);
        const generated = await runInProcess('write', folder);
        expect(generated.status, generated.stderr).toBe(0);
        const identity: { files: Array<{ file: string; sha256: string }> } = JSON.parse(
          readFileSync(
            path.join(folder, 'metriccanvas-authoring/mc-content/runtime/source-identity.json'),
            'utf8',
          ),
        );
        const entry = requiredFixture(
          identity.files.find((file: { file: string }): boolean => file.file === relative),
          'source identity entry',
        );
        expect(entry.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    scenarioTimeout * 2,
  );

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
    '本地模型评估产物不影响交付锁',
    async (): Promise<void> => {
      const localRun = path.join(
        isolated,
        'metriccanvas-authoring/test-harness/model-evals/local-runs/lock-regression',
      );
      mkdirSync(localRun, { recursive: true });
      try {
        writeFileSync(path.join(localRun, 'report.json'), '{"local":true}\n');
        const checked = await runInProcess('check', isolated, true);
        expect(checked.status, checked.stderr).toBe(0);
      } finally {
        rmSync(localRun, { recursive: true, force: true });
      }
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
      await withChangedFile('contracts/metriccanvas/page/schema.json', '{}\n', async (): Promise<void> => {
        const result = await runInProcess('check', isolated, true);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('contracts/metriccanvas/page/schema.json');
      });
    },
    scenarioTimeout,
  );

  it(
    '拒绝镜像聚合指纹锁漂移',
    async (): Promise<void> => {
      await withChangedFile('contracts/authoring-mirrors.lock.json', '{}\n', async (): Promise<void> => {
        const result = await runInProcess('check', isolated, true);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('contracts/authoring-mirrors.lock.json');
      });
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

  it.each(['tools.md', 'layouts/report.md', 'layouts/dashboard.md'])(
    '拒绝共享 Skill 作者漂移：%s',
    async (file): Promise<void> => {
      const relative = `metriccanvas-authoring/skill/metriccanvas-platform-authoring/references/${file}`;
      await withChangedFile(
        relative,
        `${readFileSync(path.join(isolated, relative), 'utf8')}\nchanged shared reference\n`,
        async (): Promise<void> => {
          const result = await runInProcess('check', isolated, true);
          expect(result.status).not.toBe(0);
          expect(result.stderr).toContain(
            'bundle-locks/skill-metriccanvas-platform-authoring.json: stale',
          );
        },
      );
    },
    scenarioTimeout,
  );

  it(
    '拒绝缺少独立 Skill 投影',
    async (): Promise<void> => {
      const relative =
        'metriccanvas-authoring/skill/metriccanvas-platform-authoring/references/layouts/report.md';
      const file = path.join(isolated, relative);
      const original = readFileSync(file);
      try {
        rmSync(file);
        const result = await runInProcess('check', isolated, true);
        expect(result.status).not.toBe(0);
        // The target workflow no longer directly links this retained projection; the bundle inventory still guards it.
        expect(result.stderr).toContain(
          'bundle-locks/skill-metriccanvas-platform-authoring.json: stale',
        );
      } finally {
        writeFileSync(file, original);
      }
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
        const authored = path.join(
          folder,
          'metriccanvas-authoring/skill/metriccanvas-platform-authoring/references/private.md',
        );
        writeFileSync(authored, '# Authored extension\n');
        const localAuthored = path.join(
          folder,
          'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/local-workflow.md',
        );
        const localOriginal = readFileSync(localAuthored, 'utf8');
        writeFileSync(localAuthored, `${localOriginal}\nLocal authored extension\n`);
        const stale = path.join(
          folder,
          'metriccanvas-authoring/skill/metriccanvas-page-builder/references/page-metadata/stale.md',
        );
        writeFileSync(stale, '# Stale projection\n');
        const staleTopic = path.join(
          folder,
          'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/authoring-knowledge/stale.json',
        );
        writeFileSync(staleTopic, '{}\n');
        const result = await runInProcess('write', folder);
        expect(result.status, result.stderr).toBe(0);
        expect(readFileSync(authored, 'utf8')).toBe('# Authored extension\n');
        expect(readFileSync(localAuthored, 'utf8')).toBe(
          `${localOriginal}\nLocal authored extension\n`,
        );
        expect(existsSync(stale)).toBe(false);
        expect(existsSync(staleTopic)).toBe(false);
        expect((await runInProcess('check', folder)).status).toBe(0);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
      // A fresh copy plus generation and a separate check need two scenario budgets;
      // each subprocess still has its own unchanged 30s ceiling.
    },
    scenarioTimeout * 2,
  );

  it(
    '拒绝重复 Skill 入口',
    async (): Promise<void> => {
      const relative = 'metriccanvas-authoring/bundle.json';
      const bundle: typeof import('../metriccanvas-authoring/bundle.json') = JSON.parse(
        readFileSync(path.join(isolated, relative), 'utf8'),
      );
      bundle.skills.push(bundle.skills[0]);
      await withChangedFile(relative, JSON.stringify(bundle), async (): Promise<void> => {
        const result = await runInProcess('check', isolated, false);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('Invalid or duplicate Skill entry');
      });
    },
    scenarioTimeout,
  );

  it(
    '旧单入口配置仍可导出且不改旧 Skill 主文',
    async (): Promise<void> => {
      const legacyRoot = mkdtempSync(path.join(tmpdir(), 'metriccanvas-legacy-skill-'));
      try {
        cpSync(isolated, legacyRoot, { recursive: true, verbatimSymlinks: true });
        const manifest = path.join(legacyRoot, 'metriccanvas-authoring/bundle.json');
        const bundle: Pick<typeof import('../metriccanvas-authoring/bundle.json'), 'skill'> & {
          skills?: typeof import('../metriccanvas-authoring/bundle.json').skills;
        } = JSON.parse(readFileSync(manifest, 'utf8'));
        delete bundle.skills;
        writeFileSync(manifest, JSON.stringify(bundle));
        const entrypoint = path.join(legacyRoot, 'metriccanvas-authoring', bundle.skill.entrypoint);
        const original = readFileSync(entrypoint, 'utf8');
        const generated = await runInProcess('write', legacyRoot);
        expect(generated.status, generated.stderr).toBe(0);
        const checked = await runInProcess('check', legacyRoot);
        expect(checked.status, checked.stderr).toBe(0);
        expect(checked.stdout).toContain('authoring contract export current');
        expect(readFileSync(entrypoint, 'utf8')).toBe(original);
      } finally {
        rmSync(legacyRoot, { recursive: true, force: true });
      }
    },
    scenarioTimeout,
  );

  registerReleaseCases();
});

function nextMinor(policy: string): { declaration: string; minor: number } {
  const match = requiredFixture(/export const CURRENT_MINOR = (?<minor>\d+);/.exec(policy), 'version match');
  const minor = Number(requiredFixture(match.groups?.minor, 'version minor')) + 1;
  if (!Number.isSafeInteger(minor)) {
    throw new Error('Invalid next minor');
  }
  return { declaration: match[0], minor };
}

function registerReleaseCases(): void {
  it(
    'Schema 升级后整包重新生成，旧页面保留且可另目录迁移',
    (): void => {
      const folder = mkdtempSync(path.join(tmpdir(), 'metriccanvas-schema-release-'));
      try {
        cpSync(isolated, folder, { recursive: true, verbatimSymlinks: true });
        const policyFile = path.join(folder, 'packages/page/src/version-bounds.ts');
        const policy = readFileSync(policyFile, 'utf8');
        const { declaration, minor } = nextMinor(policy);
        const manifestFile = path.join(
          folder,
          'metriccanvas-authoring/mc-content/mc-content.version.json',
        );
        const previous: ReleaseManifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
        const expected = `${previous.alignedWith.pageSchemaVersion.split('.')[0]}.${minor}`;
        const oldFile = path.join(
          folder,
          'packages/page/fixtures/compat/mc-layout-business-report.json',
        );
        const bytes = readFileSync(oldFile);
        writeFileSync(
          policyFile,
          policy.replace(declaration, `export const CURRENT_MINOR = ${minor};`),
        );
        // A real schema release also supplies the new version's product semantics.
        const referenceFile = path.join(folder, 'docs/page-metadata/reference-map.json');
        const reference: ReleaseReference = JSON.parse(readFileSync(referenceFile, 'utf8'));
        reference.enumNotes[expected] = '仅用于隔离回归的增量版本，不修改主工作树。';
        writeFileSync(referenceFile, JSON.stringify(reference));
        const generated = runExport([], folder);
        expect(generated.status, generated.stderr).toBe(0);
        const current: ReleaseManifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
        expect(current.alignedWith.pageSchemaVersion).toBe(expected);
        expect(current.contentSha256).not.toBe(previous.contentSha256);
        const scripts = path.join(folder, 'metriccanvas-authoring/mc-content/scripts');
        const inspected = spawnSync(
          process.execPath,
          [path.join(scripts, 'inspect-page.mjs'), oldFile],
          { cwd: tmpdir(), encoding: 'utf8' },
        );
        expect(inspected.status, inspected.stderr).toBe(0);
        expect(JSON.parse(inspected.stdout)).toMatchObject({
          readable: true,
          targetVersion: expected,
          upgrade: { possible: true },
        });
        const destination = path.join(folder, 'new-migration');
        const migrated = spawnSync(
          process.execPath,
          [path.join(scripts, 'upgrade-page.mjs'), oldFile, '--out-dir', destination],
          { cwd: tmpdir(), encoding: 'utf8' },
        );
        expect(migrated.status, migrated.stdout).toBe(0);
        expect(readFileSync(oldFile)).toEqual(bytes);
        expect(
          readFileSync(path.join(destination, 'original/mc-layout-business-report.json')),
        ).toEqual(bytes);
        expect(
          JSON.parse(
            readFileSync(path.join(destination, 'page/mc-layout-business-report.json'), 'utf8'),
          ).schemaVersion,
        ).toBe(expected);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    scenarioTimeout * 2,
  );

  it(
    'MC 事实只维护一处，同时生成内容包和兼容参考',
    async (): Promise<void> => {
      const folder = mkdtempSync(path.join(tmpdir(), 'metriccanvas-content-source-'));
      try {
        cpSync(isolated, folder, { recursive: true, verbatimSymlinks: true });
        const source = path.join(folder, 'tools/mc-content/runtime/tool-behavior.md');
        const marker = '\nMC single-source projection acceptance.\n';
        writeFileSync(source, readFileSync(source, 'utf8') + marker);
        const generated = await runInProcess('write', folder);
        expect(generated.status, generated.stderr).toBe(0);
        expect(
          readFileSync(
            path.join(folder, 'metriccanvas-authoring/mc-content/runtime/tool-behavior.md'),
            'utf8',
          ),
        ).toContain(marker);
        expect(
          readFileSync(
            path.join(
              folder,
              'metriccanvas-authoring/skill/metriccanvas-platform-authoring/references/tools.md',
            ),
            'utf8',
          ),
        ).toContain(marker);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    scenarioTimeout,
  );

  it(
    '包版本变更后拒绝旧导出并可重新生成',
    async (): Promise<void> => {
      // Two separately bounded exports and a fresh copy need a combined scenario budget.
      // Regeneration rewrites multiple projections. Give this mutating scenario its
      // own copy so ordering/shuffling cannot contaminate other drift assertions.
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
    '产品新增字段/枚举但无语义说明时生成失败，写出前不破坏已有 MC',
    (): void => {
      const folder = mkdtempSync(path.join(tmpdir(), 'metriccanvas-source-gap-'));
      try {
        cpSync(isolated, folder, { recursive: true, verbatimSymlinks: true });
        const source = path.join(folder, 'packages/page/src/schema/page.ts');
        const before = readFileSync(
          path.join(folder, 'metriccanvas-authoring/mc-content/mc-content.version.json'),
        );
        writeFileSync(
          source,
          readFileSync(source, 'utf8').replace(
            'description: z.string().optional()',
            "description: z.string().optional(), mcProbe: z.enum(['unmapped-a', 'unmapped-b']).optional()",
          ),
        );
        const result = runExport([], folder);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toMatch(/semantic|coverage|Unmapped|Missing/i);
        expect(
          readFileSync(
            path.join(folder, 'metriccanvas-authoring/mc-content/mc-content.version.json'),
          ),
        ).toEqual(before);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    scenarioTimeout,
  );

  it(
    '结构不变的语义修复使旧 MC 失效，重新生成后同源主题更新',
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
            path.join(folder, 'metriccanvas-authoring/mc-content/knowledge/table.overview.json'),
            'utf8',
          ),
        ).toContain(marker);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    scenarioTimeout * 2,
  );

  it(
    '活动 query 工具参数变动进入完整 inputSchema，内部 Adapter 不改变公共 MC',
    async (): Promise<void> => {
      const folder = mkdtempSync(path.join(tmpdir(), 'metriccanvas-registration-change-'));
      try {
        cpSync(isolated, folder, { recursive: true, verbatimSymlinks: true });
        const internal = path.join(
          folder,
          'metriccanvas-authoring/tool/metriccanvas_authoring/adapters/mc_probe.py',
        );
        writeFileSync(internal, 'raise RuntimeError("PRIVATE_MC_PROBE_ERROR")\n');
        expect((await runInProcess('check', folder)).status).toBe(0);
        const source = path.join(
          folder,
          'metriccanvas-authoring/tool/metriccanvas_authoring/entrypoints/mcp/platform_mcp.py',
        );
        writeFileSync(
          source,
          readFileSync(source, 'utf8').replace(
            'result_ref: str | None = None) -> ToolResult:',
            'result_ref: str | None = None, mc_probe: bool = False) -> ToolResult:',
          ),
        );
        expect((await runInProcess('write', folder)).status).toBe(0);
        const tool: {
          inputSchema: { properties: { mc_probe: { type: string; default: boolean } } };
        } = JSON.parse(
          readFileSync(
            path.join(folder, 'metriccanvas-authoring/mc-content/tool-contracts/query_data.json'),
            'utf8',
          ),
        );
        expect(tool.inputSchema.properties.mc_probe).toMatchObject({
          type: 'boolean',
          default: false,
        });
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    scenarioTimeout * 2,
  );

  it(
    '隔离新 minor 加入真实字段语义后，旧页检查与迁移均保留原件',
    (): void => {
      const folder = mkdtempSync(path.join(tmpdir(), 'metriccanvas-semantic-release-'));
      try {
        cpSync(isolated, folder, { recursive: true, verbatimSymlinks: true });
        const policyFile = path.join(folder, 'packages/page/src/version-bounds.ts');
        const policy = readFileSync(policyFile, 'utf8');
        const { declaration, minor } = nextMinor(policy);
        writeFileSync(
          policyFile,
          policy.replace(declaration, `export const CURRENT_MINOR = ${minor};`),
        );
        const schemaFile = path.join(folder, 'packages/page/src/schema/page.ts');
        // A real optional protocol field with semantic metadata, not just a version string.
        writeFileSync(
          schemaFile,
          readFileSync(schemaFile, 'utf8').replace(
            'description: z.string().optional()',
            "description: z.string().optional(), mcReleaseNote: z.string().optional().describe('隔离发布验收：可选迁移说明，不改变旧页显示')",
          ),
        );
        const referenceFile = path.join(folder, 'docs/page-metadata/reference-map.json');
        const reference: ReleaseReference = JSON.parse(readFileSync(referenceFile, 'utf8'));
        reference.fieldNotes.mcReleaseNote = '隔离发布验收：可选迁移说明，不改变旧页显示';
        reference.enumNotes[`6.${minor}`] = '隔离真实语义增量发布';
        writeFileSync(referenceFile, JSON.stringify(reference));
        const generated = runExport([], folder);
        expect(generated.status, generated.stderr).toBe(0);
        const scripts = path.join(folder, 'metriccanvas-authoring/mc-content/scripts');
        const input = path.join(
          folder,
          'packages/page/fixtures/compat/mc-layout-business-report.json',
        );
        const before = readFileSync(input);
        const report = spawnSync(
          process.execPath,
          [path.join(scripts, 'inspect-page.mjs'), input],
          { encoding: 'utf8' },
        );
        expect(JSON.parse(report.stdout)).toMatchObject({
          readable: true,
          upgrade: { possible: true },
        });
        const migrated = spawnSync(
          process.execPath,
          [
            path.join(scripts, 'upgrade-page.mjs'),
            input,
            '--out-dir',
            path.join(folder, 'upgraded'),
          ],
          { encoding: 'utf8' },
        );
        expect(migrated.status, migrated.stdout).toBe(0);
        expect(readFileSync(input)).toEqual(before);
        const output: string = JSON.parse(migrated.stdout).output;
        const document: { meta: { title?: string; mcReleaseNote?: string } } = JSON.parse(
          readFileSync(output, 'utf8'),
        );
        document.meta = { ...document.meta, mcReleaseNote: '真实新增字段' };
        writeFileSync(output, JSON.stringify(document));
        expect(
          JSON.parse(
            spawnSync(process.execPath, [path.join(scripts, 'inspect-page.mjs'), output], {
              encoding: 'utf8',
            }).stdout,
          ).readable,
        ).toBe(true);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    scenarioTimeout * 2,
  );
}

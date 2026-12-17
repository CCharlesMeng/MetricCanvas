import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { requiredFixture } from './fixtures/required-fixture';
import {
  prepareSourceHistory,
  sourceCheckCommands,
} from '../tools/package-build/compatibility-profile.mjs';
import vitestConfig from '../vitest.config';

const root = resolve(import.meta.dirname, '..');
const sha = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const context = {
  githubActions: 'true',
  ci: 'true',
  githubSha: sha,
  headSha: sha,
  sourceTree: tree,
  headTree: tree,
};
interface WorkflowStep {
  id?: string;
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
  with?: {
    name?: string;
    path?: string;
    'node-version'?: number;
    'python-version'?: string;
    cache?: string;
    'cache-dependency-path'?: string;
  };
}
interface WorkflowJob {
  steps: WorkflowStep[];
  'runs-on': string;
  if?: string;
  needs?: string | string[];
  strategy?: { matrix: { shard?: number[]; os?: string[] } };
}
type GateJob = WorkflowJob & { needs: string[] };
type PlatformJob = WorkflowJob & { strategy: { matrix: { os: string[] } } };
interface RegularWorkflow {
  on: { pull_request: null; push: { branches: string[] } };
  concurrency: { group: string; 'cancel-in-progress': string };
  jobs: Record<'architecture' | 'authoring' | 'tests' | 'types' | 'build', WorkflowJob> & {
    ci: GateJob;
  };
}
interface FullWorkflow {
  on: { schedule: Array<{ cron: string }>; workflow_dispatch: null };
  jobs: Record<
    | 'tests'
    | 'types'
    | 'compatibility'
    | 'authoring-distribution'
    | 'platform-distribution'
    | 'relay-release',
    WorkflowJob
  > &
    Record<'mc-distribution' | 'relay-distribution' | 'embed-distribution', PlatformJob> & {
      'ci-full': GateJob;
      'playground-browser': WorkflowJob & { strategy: { matrix: { shard: number[] } } };
    };
}

const regular: RegularWorkflow = parse(
  readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8'),
);
const full: FullWorkflow = parse(
  readFileSync(resolve(root, '.github/workflows/ci-full.yml'), 'utf8'),
);

function gate(results: unknown): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [resolve(root, 'tools/scripts/check-ci-results.mjs')], {
    env: { ...process.env, CI_JOB_RESULTS: JSON.stringify(results) },
    encoding: 'utf8',
  });
}

describe('parallel CI keeps a complete required gate', (): void => {
  it('fails closed for failed, cancelled, skipped and missing results', (): void => {
    for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
      expect(gate({ tests: { result } }).status).toBe(1);
    }
    expect(gate({}).status).toBe(1);
    expect(gate([]).status).toBe(1);
    expect(gate({ tests: { result: 'success' }, build: { result: 'success' } }).status).toBe(0);
  });

  it('requires the per-change jobs for pull requests and pushes to main', (): void => {
    expect(regular.on).toEqual({ pull_request: null, push: { branches: ['main'] } });
    expect(regular.concurrency).toEqual({
      group: 'ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}',
      'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
    });
    const { ci, ...checks } = regular.jobs;
    expect([...ci.needs].sort()).toEqual(Object.keys(checks).sort());
    expect(Object.keys(checks).sort()).toEqual([
      'architecture',
      'authoring',
      'build',
      'tests',
      'types',
    ]);
    expect(ci.if).toBe('${{ always() }}');
    expect(
      requiredFixture(requiredFixture(ci.steps.at(-1), 'ci last step').env, 'gate environment')
        .CI_JOB_RESULTS,
    ).toBe('${{ toJSON(needs) }}');
    expect(requiredFixture(ci.steps.at(-1), 'ci last step').run).toBe(
      'node tools/scripts/check-ci-results.mjs',
    );
    expect(requiredFixture(checks.types.steps.at(-1), 'checks.types last step').run).toBe(
      'pnpm check',
    );
    const architectureCommands = checks.architecture.steps.map(
      (step: { run?: string }): string => step.run ?? '',
    );
    expect(architectureCommands).toContain('pnpm hygiene:check');
    expect(architectureCommands).toContain('pnpm lint');
    expect(architectureCommands).toContain('pnpm design:facts:check');
    expect(architectureCommands).toContain('pnpm docs:check');
    expect(architectureCommands).toContain('pnpm test:governance:check');
    const architecture = requiredFixture(
      checks.architecture.steps.find((step: { run?: string }): boolean | undefined =>
        step.run?.includes('pnpm architecture:check'),
      ),
      'architecture check',
    );
    expect(
      requiredFixture(architecture.env, 'architecture environment').METRICCANVAS_ARCHITECTURE_BASE,
    ).toBe('${{ github.event.pull_request.base.sha || github.event.before }}');
    expect(
      requiredFixture(architecture.run, 'architecture command').trim().split('\n').at(-1),
    ).toBe('pnpm architecture:check');
    const testGovernance = requiredFixture(checks.architecture.steps.at(-1), 'governance step');
    expect(
      requiredFixture(testGovernance.env, 'governance environment').METRICCANVAS_TEST_BASE,
    ).toBe('${{ github.event.pull_request.base.sha || github.event.before }}');
    // PRs must audit the diff; first pushes of a branch (all-zero before) fall back to static checks.
    expect(
      requiredFixture(testGovernance.env, 'governance environment').METRICCANVAS_REQUIRE_TEST_BASE,
    ).toBe("${{ github.event_name == 'pull_request' && '1' || '' }}");
    expect(testGovernance.run).toBe('pnpm test:governance:check');
    // Source checks execute independently, rather than serially behind other jobs.
    for (const job of Object.values(checks)) {
      expect(job).not.toHaveProperty('needs');
    }
  });

  it('checks all tracked sources at the full CI commit without subtracting a baseline', (): void => {
    expect(full.jobs.types.steps).toContainEqual(
      expect.objectContaining({
        run: 'node tools/scripts/check-coding-standard.mjs --full --head HEAD',
      }),
    );
  });

  it('prepares Playground declarations before checking all projects', (): void => {
    expect(full.jobs.types.steps).toContainEqual(
      expect.objectContaining({
        run: [
          'pnpm --filter playground exec svelte-kit sync',
          'node tools/scripts/check-coding-standard.mjs --projects',
          '',
        ].join('\n'),
      }),
    );
  });

  it('shards the frequent suite and defers only the listed files to the complete suite', (): void => {
    const sharding = { 'fail-fast': false, matrix: { shard: [1, 2, 3] } };
    expect(regular.jobs.tests.strategy).toEqual(sharding);
    expect(full.jobs.tests.strategy).toEqual(sharding);
    const run = 'pnpm test --maxWorkers=2 --shard=${{ matrix.shard }}/3';
    expect(
      requiredFixture(regular.jobs.tests.steps.at(-1), 'regular.jobs.tests last step').run,
    ).toBe(
      [
        run,
        '--exclude tests/authoring-export-isolation.test.ts',
        '--exclude tests/authoring-temporal-evaluation.test.ts',
        '--exclude tests/skill-release.test.ts',
      ].join(' '),
    );
    expect(requiredFixture(full.jobs.tests.steps.at(-1), 'full.jobs.tests last step').run).toBe(
      run,
    );
    expect(
      regular.jobs.tests.steps.some(
        (step: { run?: string }): boolean => step.run === 'pnpm authoring:materialize',
      ),
    ).toBe(true);
    expect(
      full.jobs.tests.steps.some(
        (step: { run?: string }): boolean => step.run === 'pnpm authoring:materialize',
      ),
    ).toBe(true);
    expect(requiredFixture(full.jobs.types.steps.at(-1), 'full.jobs.types last step').run).toBe(
      'pnpm check',
    );
  });

  it('runs the full release checks on schedule and on demand, with a separate result', (): void => {
    expect(full.on).toEqual({ schedule: [{ cron: '17 18 * * *' }], workflow_dispatch: null });
    const { 'ci-full': fullGate, ...checks } = full.jobs;
    expect([...fullGate.needs].sort()).toEqual(Object.keys(checks).sort());
    expect(Object.keys(checks).sort()).toEqual([
      'authoring-distribution',
      'compatibility',
      'embed-distribution',
      'mc-distribution',
      'platform-distribution',
      'playground-browser',
      'relay-distribution',
      'relay-release',
      'tests',
      'types',
    ]);
    expect(fullGate.if).toBe('${{ always() }}');
    expect(requiredFixture(fullGate.steps.at(-1), 'gate last step').run).toBe(
      'node tools/scripts/check-ci-results.mjs',
    );
    expect(
      requiredFixture(requiredFixture(fullGate.steps.at(-1), 'gate last step').env, 'gate environment')
        .CI_JOB_RESULTS,
    ).toBe('${{ toJSON(needs) }}');
    const distribution = checks['mc-distribution'];
    expect(distribution.needs).toBe('authoring-distribution');
    expect(distribution.strategy.matrix.os).toEqual(['ubuntu-latest', 'windows-latest']);
    const downloadNames = distribution.steps
      .filter((step: { uses?: string }): boolean => step.uses === 'actions/download-artifact@v4')
      .map((step): string => requiredFixture(step.with?.name, 'download name'));
    expect(downloadNames).toContain('mc-content-${{ github.sha }}');
    expect(downloadNames).toContain('metriccanvas-local-authoring-${{ github.sha }}');
    expect(
      distribution.steps.some((step: { run?: string }): boolean | undefined =>
        step.run?.includes('skill-release.py verify --archive'),
      ),
    ).toBe(true);
    expect(
      distribution.steps.some((step: { run?: string }): boolean | undefined =>
        step.run?.includes('mc-content-pack.py verify --archive'),
      ),
    ).toBe(true);
  });

  it('uses the CI-only compatibility profile and uploads diagnostics without workspace dependencies', (): void => {
    const steps = full.jobs.compatibility.steps;
    const setupPythonIndex = steps.findIndex(
      (step: WorkflowStep): boolean =>
        step.uses === 'actions/setup-python@v5' &&
        step.with?.['python-version'] === '3.12' &&
        step.with?.cache === 'pip' &&
        step.with?.['cache-dependency-path'] === 'metriccanvas-authoring/tool/requirements.lock',
    );
    const pipInstallIndex = steps.findIndex(
      (step: { run?: string }): boolean =>
        step.run ===
        'python -m pip install --require-hashes -r metriccanvas-authoring/tool/requirements.lock',
    );
    const compatCheckIndex = steps.findIndex((step: { run?: string }): boolean | undefined =>
      step.run?.includes('compatibility:check'),
    );
    expect(setupPythonIndex).toBeGreaterThan(-1);
    expect(pipInstallIndex).toBeGreaterThan(setupPythonIndex);
    expect(compatCheckIndex).toBeGreaterThan(pipInstallIndex);
    expect(steps[compatCheckIndex].run).toContain('--source-checks=ci');
    const paths = requiredFixture(steps.at(-1)?.with?.path, 'compatibility paths')
      .trim()
      .split('\n');
    expect(paths).toContain('${{ runner.temp }}/metriccanvas-compatibility/*/logs/**');
    expect(paths).toContain('${{ runner.temp }}/metriccanvas-compatibility/*/*.tgz');
    expect(paths).not.toContain('${{ runner.temp }}/metriccanvas-compatibility');
    for (const path of paths) {
      expect(path).not.toMatch(/node_modules|\/source(?:\/|$)/);
    }
  });

  it('keeps authoring consistency in the regular workflow and archives in the full workflow', (): void => {
    const commands = regular.jobs.authoring.steps
      .map((step: { run?: string }): string => step.run ?? '')
      .join('\n');
    expect(commands).not.toMatch(
      /^\s*pnpm (?:test|skills:check|skills:repair:check|authoring:check)\b/m,
    );
    expect(commands).toContain('pnpm authoring:verify');
    expect(commands).toContain('git diff --exit-code -- contracts/ metriccanvas-authoring/');
    expect(commands).toContain('pnpm exec tsc --noEmit -p tools/tsconfig.skills.json');
    expect(commands).toContain('pnpm adr:index:check');
    expect(commands).not.toContain('pnpm skills:pack');
    const rootScripts = readScripts('package.json');
    expect(rootScripts['authoring:verify']).toContain('--verify-all');
    expect(rootScripts['authoring:verify']).toContain('--no-cache');
    const archiveCommands = full.jobs['authoring-distribution'].steps
      .map((step: { run?: string }): string => step.run ?? '')
      .join('\n');
    expect(archiveCommands).toContain('pnpm authoring:materialize');
    expect(archiveCommands).toContain('pnpm authoring:contracts:check');
    expect(archiveCommands).toContain('pnpm skills:pack');
    expect(archiveCommands).toContain('pnpm mc:content:test');
    expect(archiveCommands).toContain('mc-content-fixtures.py --check');
  });

  it('builds chart fixtures in the same job before the selected Embed specs run', (): void => {
    const steps: Array<{ if?: string; run?: string; env?: Record<string, string> }> =
      regular.jobs.build.steps;
    const fixtures = steps.findIndex(
      (step): boolean => step.run === 'pnpm authoring:page-reference',
    );
    const browser = steps.findIndex((step): string | undefined => step.env?.EMBED_SPECS);
    expect(fixtures).toBeGreaterThan(-1);
    expect(fixtures).toBeLessThan(browser);
    expect(steps[fixtures].if).toBe(
      "steps.targets.outputs.embed == 'true' && contains(steps.targets.outputs.embed_specs, 'chart-dependencies.spec.ts')",
    );
  });

  it('keeps basic Embed browser and size checks fast and requires both native release builds', (): void => {
    const commands = regular.jobs.build.steps
      .map((step: { run?: string }): string => step.run ?? '')
      .join('\n');
    expect(commands).toContain('pnpm build');
    expect(commands).toContain('pnpm packages:check');
    expect(commands).toContain('check:dist');
    expect(commands).toContain('playwright test mount-lifecycle.spec.ts distribution.spec.ts');
    expect(commands).toContain(
      'pnpm --filter @metriccanvas/ui exec playwright test --project=chrome',
    );
    expect(commands).toContain('pnpm --filter @metriccanvas/metric-canvas exec playwright test');
    expect(commands).toContain('pnpm --filter platform test:browser');
    expect(commands).toContain('pnpm --filter platform pack:microfrontend');
    expect(commands).toContain('pnpm --filter platform test:microfrontend');
    expect(commands).not.toContain('webpack-consumer.spec.ts');
    const distribution = full.jobs['embed-distribution'];
    expect(full.jobs['ci-full'].needs).toContain('embed-distribution');
    expect(distribution['runs-on']).toBe('${{ matrix.os }}');
    expect(distribution.strategy.matrix.os).toEqual(['ubuntu-latest', 'windows-latest']);
    expect(
      distribution.steps.some(
        (step: { run?: string }): boolean => step.run === 'pnpm test tests/embed-chunking.test.ts',
      ),
    ).toBe(true);
    expect(
      distribution.steps.some(
        (step: { run?: string }): boolean => step.run === 'pnpm --filter @metriccanvas/embed build',
      ),
    ).toBe(true);
    expect(
      distribution.steps.some(
        (step: { run?: string }): boolean =>
          step.run ===
          'pnpm --filter @metriccanvas/embed exec playwright install --with-deps chrome',
      ),
    ).toBe(true);
    const runs = distribution.steps.map((step: { run?: string }): string | undefined => step.run);
    const playwrightRun = runs.indexOf(
      'pnpm --filter @metriccanvas/embed exec playwright test --workers=1',
    );
    expect(playwrightRun).toBeGreaterThan(-1);
    expect(runs.indexOf('pnpm authoring:page-reference')).toBeGreaterThan(-1);
    expect(runs.indexOf('pnpm authoring:page-reference')).toBeLessThan(playwrightRun);
    expect(runs.join('\n')).not.toMatch(/python|authoring:materialize/);
    expect(
      requiredFixture(
        requiredFixture(distribution.steps.at(-1), 'distribution last step').with,
        'distribution artifact',
      ).path,
    ).toBe('packages/embed/dist');
  });

  it('builds and verifies pure-JS dual Relay handoff packs without Python', (): void => {
    const job = full.jobs['relay-release'];
    const commands = job.steps.flatMap((step: { run?: string }): string[] =>
      step.run ? [step.run] : [],
    );
    expect(
      job.steps.some((step: { uses?: string }): boolean => step.uses === 'actions/setup-python@v5'),
    ).toBe(false);
    expect(
      commands.some((command: string): boolean => command.startsWith('pnpm relay:handoff ')),
    ).toBe(true);
    expect(commands).toContain('pnpm exec vitest run tests/profile-pack.test.ts');
    const upload = requiredFixture(
      job.steps.find(
        (step: { uses?: string }): boolean => step.uses === 'actions/upload-artifact@v4',
      ),
      'upload step',
    );
    expect(requiredFixture(upload.with, 'upload artifact').name).toBe(
      'relay-handoff-${{ github.sha }}',
    );
    expect(requiredFixture(upload.with, 'upload artifact').path).toBe(
      '${{ runner.temp }}/relay-handoff',
    );
    expect(full.jobs['ci-full'].needs).toContain('relay-release');
  });

  it('verifies pure-JS Relay handoff on native Node 22 consumers with zero Python', (): void => {
    const job = full.jobs['relay-distribution'];
    expect(job.needs).toBe('relay-release');
    expect(job.strategy.matrix.os).toEqual(['ubuntu-latest', 'windows-latest']);
    expect(job['runs-on']).toBe('${{ matrix.os }}');
    expect(
      requiredFixture(
        job.steps.find((step: { uses?: string }): boolean => step.uses === 'actions/setup-node@v4')
          ?.with,
        'node setup',
      )['node-version'],
    ).toBe(22);
    expect(
      job.steps.some((step: { uses?: string }): boolean => step.uses === 'actions/setup-python@v5'),
    ).toBe(false);
    const download = requiredFixture(
      job.steps.find(
        (step: { uses?: string }): boolean => step.uses === 'actions/download-artifact@v4',
      ),
      'download step',
    );
    expect(requiredFixture(download.with, 'download artifact').name).toBe(
      'relay-handoff-${{ github.sha }}',
    );
    const commands = job.steps.flatMap((step: { run?: string }): string[] =>
      step.run ? [step.run] : [],
    );
    expect(
      commands.some(
        (command: string): boolean => command.includes('install.mjs') && command.includes('--dest'),
      ),
    ).toBe(true);
    expect(commands.some((command: string): boolean => command.includes('pythonRequired'))).toBe(
      true,
    );
    expect(
      commands.some(
        (command: string): boolean =>
          command.includes('pnpm') || command.includes('pip ') || command.includes('python '),
      ),
    ).toBe(false);
    expect(full.jobs['ci-full'].needs).toContain('relay-distribution');
  });
});

describe('compatibility source validation', (): void => {
  it('keeps release provenance isolated from the source checkout and exposes tree changes', (): void => {
    const sandbox = mkdtempSync(join(tmpdir(), 'compatibility-history-'));
    const git = (cwd: string, ...args: string[]): string =>
      execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    try {
      const source = mkdtempSync(join(sandbox, 'origin-'));
      const copy = mkdtempSync(join(sandbox, 'consumer-'));
      git(source, 'init', '--quiet');
      writeFileSync(join(source, 'sample'), 'tracked');
      git(source, 'add', 'sample');
      git(
        source,
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--no-gpg-sign',
        '-qm',
        'fixture',
      );
      const commit = git(source, 'rev-parse', 'HEAD');
      writeFileSync(join(source, 'sample'), 'unrelated');
      writeFileSync(join(copy, 'sample'), 'selected tree');
      prepareSourceHistory(source, copy, commit);
      expect(git(copy, 'rev-parse', 'HEAD')).toBe(commit);
      expect(git(copy, 'remote')).toBe('');
      expect(git(copy, 'status', '--porcelain')).toBe('M sample');
      expect(readFileSync(join(copy, 'sample'), 'utf8')).toBe('selected tree');
      writeFileSync(join(copy, 'sample'), 'tracked');
      expect(git(copy, 'status', '--porcelain')).toBe('');
      expect(readFileSync(join(source, 'sample'), 'utf8')).toBe('unrelated');
      expect((): void => prepareSourceHistory(source, copy, commit)).toThrow();
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('keeps standalone test/check/build as the default full profile', (): void => {
    expect(sourceCheckCommands('full', {})).toEqual(['test', 'check', 'build']);
    expect((): string[] => sourceCheckCommands('skip', context)).toThrow();
  });

  it('delegates tests/types only for the same GitHub commit and source tree', (): void => {
    expect(sourceCheckCommands('ci', context)).toEqual(['build']);
    expect((): string[] => sourceCheckCommands('ci', { ...context, githubActions: 'false' })).toThrow(
      'GitHub Actions',
    );
    expect((): string[] => sourceCheckCommands('ci', { ...context, ci: 'false' })).toThrow('GitHub Actions');
    expect((): string[] => sourceCheckCommands('ci', { ...context, githubSha: 'c'.repeat(40) })).toThrow(
      'GitHub SHA',
    );
    expect((): string[] => sourceCheckCommands('ci', { ...context, sourceTree: 'd'.repeat(40) })).toThrow(
      'source tree',
    );
  });
});

const IGNORED_TEST_DIRS = new Set([
  '.git',
  '.scratch',
  '.svelte-kit',
  '.worktrees',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'playwright-report',
  'test-results',
]);

const TEST_FILE_SUFFIXES = [
  '.test.ts',
  '.test.mjs',
  '.test.js',
  '.spec.ts',
  '.spec.mjs',
  '.browser.ts',
  '-browser.mjs',
];

function isTestFileName(name: string): boolean {
  if (TEST_FILE_SUFFIXES.some((suffix): boolean => name.endsWith(suffix))) {
    return true;
  }
  return name.startsWith('test_') && name.endsWith('.py');
}

function walkRepoTestFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_TEST_DIRS.has(entry.name)) {
      continue;
    }
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkRepoTestFiles(fullPath, out);
      continue;
    }
    if (entry.isFile() && isTestFileName(entry.name)) {
      out.push(relative(root, fullPath).replaceAll('\\', '/'));
    }
  }
  return out;
}

function readScripts(relPath: string): Record<string, string> {
  const pkg = JSON.parse(readFileSync(resolve(root, relPath), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  return pkg.scripts ?? {};
}

function extractReferencedScripts(
  commandText: string,
  filterNames: Map<string, Record<string, string>>,
): string[] {
  const expanded: string[] = [];
  for (const match of commandText.matchAll(/\bpnpm\s+(?:run\s+)?(?<script>[a-z0-9:_-]+)\b/gi)) {
    const name = requiredFixture(match.groups?.script, 'root script');
    const rootScript = filterNames.get('__root__')?.[name];
    if (rootScript) {
      expanded.push(rootScript);
    }
  }
  for (const match of commandText.matchAll(
    /\bpnpm\s+--filter\s+(?<filter>\S+)\s+(?:run\s+)?(?<script>[a-z0-9:_-]+)\b/gi,
  )) {
    const filter = requiredFixture(match.groups?.filter, 'package filter');
    const name = requiredFixture(match.groups?.script, 'package script');
    const script = filterNames.get(filter)?.[name];
    if (script) {
      expanded.push(script);
    }
  }
  return expanded;
}

function collectExpandedCiCommands(): string {
  const scriptMaps = new Map<string, Record<string, string>>([
    ['__root__', readScripts('package.json')],
    ['@metriccanvas/embed', readScripts('packages/embed/package.json')],
    ['platform', readScripts('apps/platform/package.json')],
  ]);
  const queue = [regular.jobs, full.jobs]
    .flatMap(
      (jobs): Array<{ steps?: Array<{ run?: string }> }> =>
        Object.values(jobs as Record<string, { steps?: Array<{ run?: string }> }>),
    )
    .flatMap((job): string[] => (job.steps ?? []).map((step): string => step.run ?? ''))
    .filter(Boolean);
  const visited = new Set<string>();
  const collected: string[] = [];
  while (queue.length > 0) {
    const cmd = requiredFixture(queue.shift(), 'shift result');
    if (visited.has(cmd)) {
      continue;
    }
    visited.add(cmd);
    collected.push(cmd);
    for (const next of extractReferencedScripts(cmd, scriptMaps)) {
      if (!visited.has(next)) {
        queue.push(next);
      }
    }
  }
  return collected.join('\n');
}

function globToRegExp(glob: string): RegExp {
  const regex = glob.replace(/\*\*\/|\*\*|\*|[.+?^${}()|[\]\\]/g, (token): string => {
    if (token === '**/') {
      return '(?:.+/)?';
    }
    if (token === '**') {
      return '.*';
    }
    if (token === '*') {
      return '[^/]*';
    }
    return `\\${token}`;
  });
  return new RegExp(`^${regex}$`);
}

const BROWSER_SURFACE_RULES: ReadonlyArray<{
  prefix: string;
  suffix: string;
  commands: readonly string[];
  allowedFiles?: ReadonlySet<string>;
}> = [
  {
    prefix: 'packages/embed/tests/browser/',
    suffix: '.spec.ts',
    commands: ['pnpm --filter @metriccanvas/embed exec playwright test --workers=1'],
  },
  {
    prefix: 'packages/metric-canvas/tests/browser/',
    suffix: '.spec.ts',
    commands: ['pnpm --filter @metriccanvas/metric-canvas exec playwright test'],
  },
  {
    prefix: 'apps/platform/tests/workbench/',
    suffix: '.browser.ts',
    commands: ['pnpm --filter platform test:browser'],
  },
  {
    prefix: 'apps/platform/tests/embed/',
    suffix: '.browser.ts',
    commands: ['pnpm --filter platform test:embed'],
  },
  {
    prefix: 'apps/platform/tests/microfrontend/',
    suffix: '.browser.ts',
    commands: [
      'pnpm --filter platform test:microfrontend',
      'pnpm --filter platform test:microfrontend:debug',
    ],
    allowedFiles: new Set([
      'apps/platform/tests/microfrontend/production-lifecycle.browser.ts',
      'apps/platform/tests/microfrontend/pangu-deployment.browser.ts',
      'apps/platform/tests/microfrontend/debug-sourcemap.browser.ts',
    ]),
  },
  {
    prefix: 'apps/playground/tests/',
    suffix: '.browser.ts',
    commands: ['--project=default --shard=${{ matrix.shard }}/4', '--project=perf --no-deps'],
  },
];

function isBrowserFileCovered(filePath: string, ciCommands: string): boolean {
  if (filePath === 'packages/ui/tests/browser/restore.spec.ts') {
    return readFileSync(resolve(root, 'packages/ui/playwright.config.ts'), 'utf8').includes(
      'SDD_RESTORE_COLLECTOR',
    );
  }
  if (filePath.startsWith('packages/ui/tests/browser/') && filePath.endsWith('.spec.ts')) {
    return ciCommands.includes(
      'pnpm --filter @metriccanvas/ui exec playwright test --project=chrome',
    );
  }
  const rule = BROWSER_SURFACE_RULES.find(
    (entry): boolean => filePath.startsWith(entry.prefix) && filePath.endsWith(entry.suffix),
  );
  if (!rule) {
    return false;
  }
  if (rule.allowedFiles && !rule.allowedFiles.has(filePath)) {
    return false;
  }
  return rule.commands.every((cmd): boolean => ciCommands.includes(cmd));
}

function isTestFileCovered(
  filePath: string,
  vitestPatterns: RegExp[],
  ciCommands: string,
): boolean {
  if (filePath.endsWith('.test.ts')) {
    return (
      ciCommands.includes('vitest run') && vitestPatterns.some((pattern): boolean => pattern.test(filePath))
    );
  }
  if (filePath.endsWith('.test.mjs')) {
    if (ciCommands.includes(filePath)) {
      return true;
    }
    return (
      filePath === 'packages/embed/tests/bundle-output.test.mjs' &&
      ciCommands.includes('tests/bundle-output.test.mjs')
    );
  }
  if (filePath.endsWith('.py')) {
    if (filePath.startsWith('tools/authoring-e2e/')) {
      return ciCommands.includes('tools/authoring-e2e');
    }
    return false;
  }
  return isBrowserFileCovered(filePath, ciCommands);
}

describe('zero-blackhole layered CI & zero orphan test suites', (): void => {
  it('prunes regular CI browser suites by changed path with Playwright cache and safe env passing', (): void => {
    const buildJob = regular.jobs.build;
    expect(buildJob).not.toHaveProperty('if');
    const stepIds = buildJob.steps.map((s: { id?: string }): string | undefined => s.id).filter(Boolean);
    expect(stepIds).toContain('targets');
    expect(
      buildJob.steps.some((s: { uses?: string }): boolean | undefined => s.uses?.startsWith('actions/cache@')),
    ).toBe(true);
    const buildCommands = buildJob.steps.map((s: { run?: string }): string => s.run ?? '').join('\n');
    expect(buildCommands).toContain('tools/scripts/select-pr-browser-targets.mjs');
    expect(buildCommands).not.toContain('${{ steps.targets.outputs');
    expect(
      buildJob.steps.some((s: { env?: Record<string, string> }): boolean | undefined =>
        s.env?.PLAYGROUND_SPECS?.includes('playground_specs'),
      ),
    ).toBe(true);
    expect(
      buildJob.steps.some((s: { env?: Record<string, string> }): boolean | undefined =>
        s.env?.EMBED_SPECS?.includes('embed_specs'),
      ),
    ).toBe(true);
    expect(
      buildJob.steps.some(
        (s: { if?: string; run?: string }): boolean =>
          s.if === "steps.targets.outputs.platform_embed == 'true'" &&
          (s.run ?? '').includes('pnpm --filter platform pack:embed') &&
          (s.run ?? '').includes('pnpm --filter platform test:embed'),
      ),
    ).toBe(true);
    expect(
      regular.jobs.authoring.steps.map((s: { run?: string }): string => s.run ?? '').join('\n'),
    ).toContain('check-governance.test.mjs');
    expect(
      regular.jobs.architecture.steps.map((s: { run?: string }): string => s.run ?? '').join('\n'),
    ).toContain('optimize-svg.test.mjs');
  });

  it('covers full Playground/UI/MetricCanvas/Platform/Embed browser shards and core Stryker smoke in CI full', (): void => {
    const playgroundJob = full.jobs['playground-browser'];
    expect(playgroundJob.strategy.matrix.shard).toEqual([1, 2, 3, 4]);
    const playgroundRuns = playgroundJob.steps.map((s: { run?: string }): string => s.run ?? '').join('\n');
    expect(playgroundRuns).toContain(
      'playwright test --project=default --shard=${{ matrix.shard }}/4',
    );
    expect(playgroundRuns).toContain('playwright test --project=perf --no-deps');
    const platformRuns = full.jobs['platform-distribution'].steps
      .map((s: { run?: string }): string => s.run ?? '')
      .join('\n');
    expect(platformRuns).toContain(
      'pnpm --filter @metriccanvas/ui exec playwright test --project=chrome',
    );
    expect(platformRuns).toContain(
      'pnpm --filter @metriccanvas/metric-canvas exec playwright test',
    );
    expect(platformRuns).toContain('pnpm --filter platform test:browser');
    expect(platformRuns).toContain('pnpm --filter platform test:microfrontend');
    expect(platformRuns).toContain('pnpm --filter platform test:microfrontend:debug');
    const authoringRuns = full.jobs['authoring-distribution'].steps
      .map((s: { run?: string }): string => s.run ?? '')
      .join('\n');
    expect(authoringRuns).toContain('tools/authoring-e2e');
    expect(authoringRuns).toContain('pnpm mutation:audit -- --core');
  });

  it('has 0 orphan test suites across all workspace packages, apps and tools', (): void => {
    const includes = ((vitestConfig as { test?: { include?: string[] } }).test?.include ?? []).map(
      globToRegExp,
    );
    const ciCommands = collectExpandedCiCommands();
    const allFiles = ['apps', 'packages', 'tests', 'tools'].flatMap((dir): string[] =>
      walkRepoTestFiles(resolve(root, dir)),
    );
    expect(allFiles.length).toBeGreaterThan(500);
    const orphans = allFiles.filter(
      (filePath): boolean => !isTestFileCovered(filePath, includes, ciCommands),
    );
    expect(orphans).toEqual([]);
  });
});

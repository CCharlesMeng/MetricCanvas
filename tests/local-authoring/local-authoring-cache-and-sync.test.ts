import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
  stat,
  utimes,
} from 'node:fs/promises';
import os from 'node:os';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it, vi, beforeAll } from 'vitest';
import { requiredFixture } from '../fixtures/required-fixture';
import {
  getLocalBuildCacheStats,
  withLocalBuildCache,
} from '../../tools/scripts/local-authoring/local-authoring-build-cache';
import { runFinishEditCli } from '../../tools/scripts/local-authoring/local-authoring-edit-guard';
import {
  localValidatorOutputs,
  referenceProjection,
} from '../../tools/scripts/local-authoring/local-authoring-projection';
import { validate } from '../../packages/page/src/validate';
import { requiredMinorVersion, versionPolicy } from '../../packages/page/src/version';
import { KnowledgePartCache } from '../../tools/scripts/local-authoring/local-authoring-generation-cache';
import { syncGeneratedTree } from '../../tools/scripts/local-authoring/local-authoring-output-sync';

interface ProjectedPage {
  schemaVersion: string;
  iocHeader?: object;
  sections: Array<{ components: Array<{ type: string }> }>;
}

interface BuildFixture<Folder extends string = string> {
  outputs: Map<string, string>;
  files: string[];
  directories: Folder[];
}

describe('local-authoring-build-cache', (): void => {
  const temporary = mkdtempSync(path.join(tmpdir(), 'metriccanvas-build-cache-test-'));
  afterAll((): Promise<void> => rm(temporary, { recursive: true, force: true }));

  async function fixture(name: string): Promise<string> {
    const root = path.join(temporary, name);
    await mkdir(path.join(root, 'tools/scripts/local-authoring'), { recursive: true });
    for (const file of ['local-authoring-projection.ts', 'local-authoring-build-cache.ts']) {
      await cp(
        path.join(process.cwd(), 'tools/scripts/local-authoring', file),
        path.join(root, 'tools/scripts/local-authoring', file),
      );
    }
    await writeFile(path.join(root, 'package.json'), '{"type":"module"}');
    await writeFile(path.join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    await writeFile(path.join(root, 'tools/scripts/value.js'), 'export const value = 1;');
    await writeFile(
      path.join(root, 'tools/scripts/entry.ts'),
      'import {value} from "./value"; console.log(value);',
    );
    return root;
  }

  async function execute(root: string, cacheDir: string, cache = true): Promise<Map<string, string>> {
    return localValidatorOutputs(root, 'tools/scripts/entry.ts', 'scripts/entry.mjs', {
      cacheDir,
      cache,
    });
  }

  function delta(before: ReturnType<typeof getLocalBuildCacheStats>): { hits: number; misses: number; disabled: number } {
    const after = getLocalBuildCacheStats();
    return {
      hits: after.hits - before.hits,
      misses: after.misses - before.misses,
      disabled: after.disabled - before.disabled,
    };
  }

  describe.sequential('local deterministic bundle cache', (): void => {
    it('canonicalizes shared pnpm dependency paths containing dot segments before recording them', async (): Promise<void> => {
      const installed = await fixture('dot-installed');
      const root = await fixture('dot-consumer');
      await mkdir(path.join(installed, 'node_modules/.bin'), { recursive: true });
      await mkdir(path.join(installed, 'node_modules/.pnpm/node_modules'), { recursive: true });
      await symlink(path.join(installed, 'node_modules'), path.join(root, 'node_modules'));
      const cacheDir = path.join(temporary, 'dot-cache');
      const build = async (): Promise<BuildFixture> => ({
        outputs: new Map([['result', 'same']]),
        files: [path.join(root, 'package.json')],
        directories: [`${installed}/node_modules/.bin/../.pnpm/node_modules`],
      });
      await withLocalBuildCache(root, 'dot-path', { cacheDir }, build);
      const before = getLocalBuildCacheStats();
      await withLocalBuildCache(root, 'dot-path', { cacheDir }, build);
      expect(delta(before).hits).toBe(1);
    });

    it('validates an external NODE_PATH probe against its own installation', async (): Promise<void> => {
      const root = await fixture('external-node-path');
      const installedScope = path.join(root, 'node_modules/.pnpm/node_modules');
      const externalScope = path.join(temporary, 'external-tools/node_modules/.pnpm/node_modules');
      await mkdir(installedScope, { recursive: true });
      const cacheDir = path.join(temporary, 'external-node-path-cache');
      const build = async (): Promise<BuildFixture> => ({
        outputs: new Map([['result', 'same']]),
        files: [path.join(root, 'package.json')],
        directories: [externalScope],
      });
      vi.stubEnv('NODE_PATH', externalScope);
      try {
        await withLocalBuildCache(root, 'external-node-path', { cacheDir }, build);
        let before = getLocalBuildCacheStats();
        await withLocalBuildCache(root, 'external-node-path', { cacheDir }, build);
        expect(delta(before).hits).toBe(1);

        await mkdir(externalScope, { recursive: true });
        before = getLocalBuildCacheStats();
        await withLocalBuildCache(root, 'external-node-path', { cacheDir }, build);
        expect(delta(before).misses).toBe(1);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('reuses identical graphs across directories and matches uncached output byte for byte', async (): Promise<void> => {
      const first = await fixture('cross-first');
      const second = await fixture('cross-second');
      const cache = path.join(temporary, 'cross-cache');
      const before = getLocalBuildCacheStats();
      const cold = await execute(first, cache);
      const hot = await execute(second, cache);
      const uncached = await execute(second, cache, false);
      expect([...hot]).toEqual([...cold]);
      expect([...uncached]).toEqual([...cold]);
      expect(delta(before)).toEqual({ hits: 1, misses: 1, disabled: 1 });
      expect([...hot.values()].join('\n')).not.toContain(temporary);
    });

    it('invalidates transitive bytes, new preferred modules, new imports, locks and resolver config', async (): Promise<void> => {
      const root = await fixture('invalidations');
      const cache = path.join(temporary, 'invalidations-cache');
      await execute(root, cache);
      const changes: Array<[string, string]> = [
        ['tools/scripts/value.js', 'export const value = 2;'],
        ['tools/scripts/value.ts', 'export const value = 3;'],
        ['tools/scripts/extra.ts', 'export const extra = 4;'],
        [
          'tools/scripts/entry.ts',
          'import {value} from "./value"; import {extra} from "./extra"; console.log(value + extra);',
        ],
        ['pnpm-lock.yaml', 'lockfileVersion: 9\n# new dependency resolution\n'],
        ['tsconfig.json', '{"compilerOptions":{"target":"ES2022"}}'],
      ];
      for (const [file, contents] of changes) {
        await writeFile(path.join(root, file), contents);
        const before = getLocalBuildCacheStats();
        const cached = await execute(root, cache);
        expect(delta(before).misses).toBe(1);
        expect([...cached]).toEqual([...(await execute(root, cache, false))]);
      }
    });

    it('does not rebuild for edits to unrelated README or example bytes', async (): Promise<void> => {
      const root = await fixture('unrelated');
      const cache = path.join(temporary, 'unrelated-cache');
      await writeFile(path.join(root, 'README.md'), 'first');
      await mkdir(path.join(root, 'pages'));
      await writeFile(path.join(root, 'pages/example.json'), '{"value":1}');
      await execute(root, cache);
      await writeFile(path.join(root, 'README.md'), 'second');
      await writeFile(path.join(root, 'pages/example.json'), '{"value":2}');
      const before = getLocalBuildCacheStats();
      await execute(root, cache);
      expect(delta(before).hits).toBe(1);
    });

    it('recovers corrupt, deleted and unverifiable cached outputs and supports environment bypass', async (): Promise<void> => {
      const root = await fixture('recovery');
      const cache = path.join(temporary, 'recovery-cache');
      const original = await execute(root, cache);
      const record = path.join(cache, (await readdir(cache))[0]);
      for (const contents of ['{broken', JSON.stringify({ format: 1 }), '{}']) {
        await writeFile(record, contents);
        const before = getLocalBuildCacheStats();
        expect([...(await execute(root, cache))]).toEqual([...original]);
        expect(delta(before).misses).toBe(1);
      }
      const parsed: { outputs: Array<[string, string]> } = JSON.parse(
        await readFile(record, 'utf8'),
      );
      parsed.outputs[0][1] += 'corruption';
      await writeFile(record, JSON.stringify(parsed));
      expect([...(await execute(root, cache))]).toEqual([...original]);
      await rm(record);
      expect([...(await execute(root, cache))]).toEqual([...original]);
      const previous = process.env.METRICCANVAS_LOCAL_BUILD_CACHE;
      try {
        process.env.METRICCANVAS_LOCAL_BUILD_CACHE = '0';
        const before = getLocalBuildCacheStats();
        expect([...(await execute(root, cache))]).toEqual([...original]);
        expect(delta(before).disabled).toBe(1);
      } finally {
        if (previous === undefined) {
          delete process.env.METRICCANVAS_LOCAL_BUILD_CACHE;
        } else {
          process.env.METRICCANVAS_LOCAL_BUILD_CACHE = previous;
        }
      }
    });

    it('tracks actual dependency bytes, metadata, licenses and a newly nearer package', async (): Promise<void> => {
      const root = await fixture('dependencies');
      const cache = path.join(temporary, 'dependency-cache');
      const dependency = path.join(root, 'node_modules/example-dependency');
      await mkdir(dependency, { recursive: true });
      await writeFile(
        path.join(dependency, 'package.json'),
        '{"name":"example-dependency","version":"1.0.0","main":"index.js","license":"MIT"}',
      );
      await writeFile(path.join(dependency, 'index.js'), 'module.exports = 1;');
      await writeFile(path.join(dependency, 'LICENSE'), 'original license');
      await writeFile(
        path.join(root, 'tools/scripts/entry.ts'),
        'import value from "example-dependency"; console.log(value);',
      );
      await execute(root, cache);
      for (const [name, contents] of [
        ['index.js', 'module.exports = 2;'],
        ['LICENSE', 'updated license'],
        [
          'package.json',
          '{"name":"example-dependency","version":"1.0.1","main":"index.js","license":"MIT"}',
        ],
      ]) {
        await writeFile(path.join(dependency, name), contents);
        const priorStats = getLocalBuildCacheStats();
        const fresh = await execute(root, cache);
        expect(delta(priorStats).misses).toBe(1);
        expect([...fresh]).toEqual([...(await execute(root, cache, false))]);
      }
      const nearer = path.join(root, 'tools/node_modules/example-dependency');
      await mkdir(path.dirname(nearer), { recursive: true });
      await cp(dependency, nearer, { recursive: true });
      await writeFile(path.join(nearer, 'index.js'), 'module.exports = 7;');
      const before = getLocalBuildCacheStats();
      const actual = await execute(root, cache);
      expect(delta(before).misses).toBe(1);
      expect([...actual]).toEqual([...(await execute(root, cache, false))]);
    });

    it('detects a re-pointed installed package while old dependency bytes remain available', async (): Promise<void> => {
      const root = await fixture('symlink');
      const cache = path.join(temporary, 'symlink-cache');
      const packages = ['version-one', 'version-two'].map((version): string =>
        path.join(root, 'node_modules/.pnpm', version, 'node_modules/dependency'),
      );
      for (const [index, folder] of packages.entries()) {
        await mkdir(folder, { recursive: true });
        await writeFile(
          path.join(folder, 'package.json'),
          '{"name":"dependency","version":"1.0.0","main":"index.js"}',
        );
        await writeFile(path.join(folder, 'index.js'), `module.exports = ${index};`);
        await writeFile(path.join(folder, 'LICENSE'), 'license');
      }
      const link = path.join(root, 'node_modules/dependency');
      await symlink(packages[0], link);
      await writeFile(
        path.join(root, 'tools/scripts/entry.ts'),
        'import value from "dependency"; console.log(value);',
      );
      const first = await execute(root, cache);
      await rm(link);
      await symlink(packages[1], link);
      const before = getLocalBuildCacheStats();
      const second = await execute(root, cache);
      expect(delta(before).misses).toBe(1);
      expect([...second]).not.toEqual([...first]);
      expect([...second]).toEqual([...(await execute(root, cache, false))]);
    });

    it('detects transitive package resolution changes in a shared external pnpm installation', async (): Promise<void> => {
      const root = await fixture('transitive-package');
      const cache = path.join(temporary, 'transitive-package-cache');
      const installed = path.join(temporary, 'shared-install/node_modules');
      const outer = path.join(installed, '.pnpm/outer/node_modules/outer');
      const inners = ['one', 'two'].map((name): string =>
        path.join(installed, `.pnpm/${name}/node_modules/inner`),
      );
      for (const [index, folder] of [outer, ...inners].entries()) {
        await mkdir(folder, { recursive: true });
        await writeFile(
          path.join(folder, 'package.json'),
          JSON.stringify({ name: index > 0 ? 'inner' : 'outer', version: '1.0.0', main: 'index.js' }),
        );
        await writeFile(path.join(folder, 'LICENSE'), 'license');
        await writeFile(
          path.join(folder, 'index.js'),
          index > 0 ? `module.exports = ${index};` : 'module.exports = require("inner");',
        );
      }
      await symlink(outer, path.join(installed, 'outer'));
      await symlink(installed, path.join(root, 'node_modules'));
      const link = path.join(path.dirname(outer), 'inner');
      await symlink(inners[0], link);
      await writeFile(
        path.join(root, 'tools/scripts/entry.ts'),
        'import value from "outer"; console.log(value);',
      );
      const first = await execute(root, cache);
      await rm(link);
      await symlink(inners[1], link);
      const before = getLocalBuildCacheStats();
      const actual = await execute(root, cache);
      expect(delta(before).misses).toBe(1);
      expect([...actual]).not.toEqual([...first]);
      expect([...actual]).toEqual([...(await execute(root, cache, false))]);
    });

    it('invalidates a whole node_modules scope retargeted to different bytes at identical pnpm paths', async (): Promise<void> => {
      const root = await fixture('scope-retarget');
      const cache = path.join(temporary, 'scope-retarget-cache');
      const installations = ['install-a', 'install-b'].map((name): string =>
        path.join(temporary, name, 'node_modules'),
      );
      for (const [index, installation] of installations.entries()) {
        const dependency = path.join(installation, '.pnpm/same-version/node_modules/dependency');
        await mkdir(dependency, { recursive: true });
        await writeFile(
          path.join(dependency, 'package.json'),
          '{"name":"dependency","version":"1.0.0","main":"index.js"}',
        );
        await writeFile(path.join(dependency, 'index.js'), `module.exports = ${index};`);
        await writeFile(path.join(dependency, 'LICENSE'), 'license');
        await symlink(
          '.pnpm/same-version/node_modules/dependency',
          path.join(installation, 'dependency'),
        );
      }
      const consumer = path.join(root, 'packages/consumer');
      await mkdir(consumer, { recursive: true });
      await symlink(installations[0], path.join(root, 'node_modules'));
      const scope = path.join(consumer, 'node_modules');
      await symlink(installations[0], scope);
      await writeFile(
        path.join(consumer, 'index.ts'),
        'import value from "dependency"; export default value;',
      );
      await writeFile(
        path.join(root, 'tools/scripts/entry.ts'),
        'import value from "../../packages/consumer"; console.log(value);',
      );
      const first = await execute(root, cache);
      await rm(scope);
      await symlink(installations[1], scope);
      const before = getLocalBuildCacheStats();
      const actual = await execute(root, cache);
      expect(delta(before).misses).toBe(1);
      expect([...actual]).not.toEqual([...first]);
      expect([...actual]).toEqual([...(await execute(root, cache, false))]);
    });

    it('detects a re-pointed source symlink imported without an extension', async (): Promise<void> => {
      const root = await fixture('source-symlink');
      const cache = path.join(temporary, 'source-symlink-cache');
      await writeFile(path.join(root, 'tools/scripts/one.js'), 'export const value = 1;');
      await writeFile(path.join(root, 'tools/scripts/two.js'), 'export const value = 2;');
      const link = path.join(root, 'tools/scripts/value.js');
      await rm(link);
      await symlink('one.js', link);
      await execute(root, cache);
      await rm(link);
      await symlink('two.js', link);
      const before = getLocalBuildCacheStats();
      const actual = await execute(root, cache);
      expect(delta(before).misses).toBe(1);
      expect([...actual]).toEqual([...(await execute(root, cache, false))]);
    });

    it('tracks configured alias targets and inherited configuration', async (): Promise<void> => {
      const root = await fixture('aliases');
      const cache = path.join(temporary, 'alias-cache');
      await mkdir(path.join(root, 'aliases'));
      await writeFile(path.join(root, 'tsconfig.json'), '{"extends":"./base.json"}');
      await writeFile(
        path.join(root, 'base.json'),
        '{"compilerOptions":{"baseUrl":".","paths":{"@value":["aliases/value"]}}}',
      );
      await writeFile(path.join(root, 'aliases/value.js'), 'export default 1;');
      await writeFile(
        path.join(root, 'tools/scripts/entry.ts'),
        'import value from "@value"; console.log(value);',
      );
      await execute(root, cache);
      await writeFile(path.join(root, 'aliases/value.ts'), 'export default 8;');
      let before = getLocalBuildCacheStats();
      const preferred = await execute(root, cache);
      expect(delta(before).misses).toBe(1);
      expect([...preferred]).toEqual([...(await execute(root, cache, false))]);
      await writeFile(
        path.join(root, 'base.json'),
        '{"compilerOptions":{"baseUrl":".","paths":{"@value":["aliases/value.js"]}}}',
      );
      before = getLocalBuildCacheStats();
      const changed = await execute(root, cache);
      expect(delta(before).misses).toBe(1);
      expect([...changed]).toEqual([...(await execute(root, cache, false))]);
    });

    it('keeps concurrent cache writes atomic and an unwritable cache optional', async (): Promise<void> => {
      const root = await fixture('concurrent');
      const cache = path.join(temporary, 'concurrent-cache');
      const results = await Promise.all([
        execute(root, cache),
        execute(root, cache),
        execute(root, cache),
      ]);
      expect(results.map((result): [string, string][] => [...result])).toEqual(results.map((): [string, string][] => [...results[0]]));
      expect(await readdir(cache)).toHaveLength(1);
      const before = getLocalBuildCacheStats();
      expect([...(await execute(root, cache))]).toEqual([...results[0]]);
      expect(delta(before).hits).toBe(1);
      const blocked = path.join(temporary, 'blocked-cache');
      await writeFile(blocked, 'regular file');
      expect([...(await execute(root, blocked))]).toEqual([...results[0]]);
    });

    it('uses a cold build when a resolver config outside the checkout can affect resolution', async (): Promise<void> => {
      const root = await fixture('external-config/checkout');
      const cache = path.join(temporary, 'external-config-cache');
      await writeFile(
        path.join(path.dirname(root), 'tsconfig.json'),
        '{"compilerOptions":{"target":"ES2022"}}',
      );
      const before = getLocalBuildCacheStats();
      const actual = await execute(root, cache);
      expect(delta(before).disabled).toBe(1);
      expect([...actual]).toEqual([...(await execute(root, cache, false))]);
    });

    it('accepts a checkout reached through a directory symlink in the generic cache API', async (): Promise<void> => {
      const actual = await fixture('generic-root');
      const linked = path.join(temporary, 'generic-linked');
      await symlink(actual, linked);
      const cacheDir = path.join(temporary, 'generic-cache');
      let builds = 0;
      const build = async (): Promise<BuildFixture> => ({
        outputs: new Map([['result', String(++builds)]]),
        files: [path.join(linked, 'package.json')],
        directories: [path.join(linked, 'tools')],
      });
      const first = await withLocalBuildCache(linked, 'generic', { cacheDir }, build);
      const second = await withLocalBuildCache(linked, 'generic', { cacheDir }, build);
      expect([...second]).toEqual([...first]);
      expect(builds).toBe(1);
    });

    it('uses build options and never hides a cold build failure behind a stale record', async (): Promise<void> => {
      const root = await fixture('failure');
      const cache = path.join(temporary, 'failure-cache');
      await execute(root, cache);
      await writeFile(path.join(root, 'tools/scripts/value.js'), 'invalid !!!');
      await expect(execute(root, cache)).rejects.toThrow();
      let builds = 0;
      const build = async (): Promise<BuildFixture<never>> => ({
        outputs: new Map([['result', String(++builds)]]),
        files: [path.join(root, 'package.json')],
        directories: [],
      });
      await withLocalBuildCache(root, { parameter: 1 }, { cacheDir: cache }, build);
      await withLocalBuildCache(root, { parameter: 2 }, { cacheDir: cache }, build);
      expect(builds).toBe(2);
    });
  });

  function projectExample(document: unknown): string {
    return requiredFixture(referenceProjection(
      new Map([['page/reference/examples/sample.json', `${JSON.stringify(document, null, 2)}\n`]]),
    ).get('examples/sample.json'), 'sample.json');
  }

  it('retains the bytes and version of a valid example when the current minor changes independently', (): void => {
    const document = {
      schemaVersion: '6.51',
      id: 'stable-example',
      meta: { title: 'Stable' },
      layout: 'dashboard',
      dataSources: {},
      sections: [
        {
          id: 'main',
          components: [
            { id: 'text', type: 'text', layout: { span: 12 }, props: { body: 'Stable' } },
          ],
        },
      ],
    };
    expect(validate(document)).toEqual([]);
    const original = `${JSON.stringify(document, null, 2)}\n`;
    expect(projectExample(document)).toBe(original);
    expect(document.schemaVersion).not.toBe(versionPolicy.current);
  });

  it('still upgrades examples that actually require a capability floor or legacy header migration', (): void => {
    const document = {
      schemaVersion: '6.51',
      id: 'upgrade-example',
      meta: { title: 'Upgrade' },
      layout: 'dashboard',
      dataSources: {},
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'header',
              type: 'iocHeader',
              layout: { span: 12 },
              props: { identity: { title: 'Upgrade' } },
            },
          ],
        },
      ],
    };
    expect(validate(document).length).toBeGreaterThan(0);
    const upgraded: ProjectedPage = JSON.parse(projectExample(document));
    expect(upgraded.schemaVersion).toBe(`6.${requiredMinorVersion(upgraded)}`);
    expect(validate(upgraded)).toEqual([]);
    expect(document.schemaVersion).toBe('6.51');
  });

  it('migrates a legacy root IOC header even when its declared version is still accepted', (): void => {
    const document = {
      schemaVersion: '6.51',
      id: 'legacy-header',
      layout: 'dashboard',
      dataSources: {},
      iocHeader: { identity: { title: 'Legacy' } },
      sections: [
        {
          id: 'main',
          components: [{ id: 'text', type: 'text', layout: { span: 12 }, props: { body: 'Body' } }],
        },
      ],
    };
    const upgraded: ProjectedPage = JSON.parse(projectExample(document));
    expect(upgraded.schemaVersion).toBe(`6.${requiredMinorVersion(upgraded)}`);
    expect(upgraded.iocHeader).toBeUndefined();
    expect(upgraded.sections[0].components[0].type).toBe('iocHeader');
    expect(validate(upgraded)).toEqual([]);
  });

  async function copyRealValidatorTree(root: string): Promise<void> {
    const source = process.cwd();
    const inputs = [
      'tools/scripts',
      'packages/page',
      'pnpm-lock.yaml',
      'package.json',
      'tsconfig.base.json',
    ];
    const ignored = new Set(['node_modules', '__pycache__', 'dist']);
    for (const relative of inputs) {
      await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
      await cp(path.join(source, relative), path.join(root, relative), {
        recursive: true,
        filter: (file): boolean => !ignored.has(path.basename(file)),
      });
    }
    await symlink(path.join(source, 'node_modules'), path.join(root, 'node_modules'));
    await symlink(
      path.join(source, 'packages/page/node_modules'),
      path.join(root, 'packages/page/node_modules'),
    );
  }

  it('reuses a real heavy validator across an isolated shared-install checkout and matches an uncached build', async (): Promise<void> => {
    const root = path.join(temporary, 'real-validator-checkout');
    const cacheDir = path.join(temporary, 'real-validator-cache');
    await copyRealValidatorTree(root);
    const beforePrime = getLocalBuildCacheStats();
    const entry = 'tools/scripts/local-authoring/local-authoring-validator.ts';
    const out = 'scripts/validate-page.mjs';
    const original = await localValidatorOutputs(process.cwd(), entry, out, { cacheDir });
    const priming = delta(beforePrime);
    const records = await readdir(cacheDir).catch((): never[] => []);
    let before = getLocalBuildCacheStats();
    const isolated = await localValidatorOutputs(root, entry, out, { cacheDir });
    expect(
      delta(before),
      `Shared-install lookup after priming: ${JSON.stringify(priming)}, ${records.length} records`,
    ).toEqual({ hits: 1, misses: 0, disabled: 0 });
    expect([...isolated]).toEqual([...original]);
    // A cold build inside the same isolation layout must validate its own graph;
    // priming only from the source root hides physical/virtual pnpm scope drift.
    await rm(cacheDir, { recursive: true, force: true });
    before = getLocalBuildCacheStats();
    const isolatedCold = await localValidatorOutputs(root, entry, out, { cacheDir });
    expect(delta(before).misses).toBe(1);
    expect([...isolatedCold]).toEqual([...original]);
    // Export regenerates output directories and descriptions outside this graph.
    await mkdir(path.join(root, 'contracts/generated'), { recursive: true });
    await writeFile(
      path.join(root, 'contracts/generated/README.md'),
      'Generated output, not a build input.',
    );
    await writeFile(path.join(root, 'README.md'), 'Changed authoring guidance.');
    before = getLocalBuildCacheStats();
    const repeated = await localValidatorOutputs(root, entry, out, { cacheDir });
    expect(delta(before).hits).toBe(1);
    const uncached = await localValidatorOutputs(root, entry, out, { cacheDir, cache: false });
    expect([...uncached]).toEqual([...repeated]);
    expect([...uncached.values()].join('\n')).not.toContain(root);
    before = getLocalBuildCacheStats();
    await localValidatorOutputs(root, entry, out, { cacheDir });
    expect(delta(before).hits).toBe(1);
  }, 30_000);

  it('migrates 5.x recommendation examples to the lowest supported 6.x capability version', (): void => {
    const document = {
      schemaVersion: '5.4',
      id: 'legacy-five',
      layoutForm: 'dashboard',
      dashboardToolbar: 'hidden',
      dataSources: {},
      sections: [
        {
          id: 'main',
          components: [{ id: 'text', type: 'text', layout: { span: 12 }, props: { body: 'Body' } }],
        },
      ],
    };
    const upgraded: ProjectedPage = JSON.parse(projectExample(document));
    expect(upgraded.schemaVersion).toBe('6.5');
    expect(validate(upgraded)).toEqual([]);
  });
});

describe('local-authoring-generation-cache', (): void => {
  it('reuses independent knowledge parts and rebuilds only changed inputs or algorithms', async (): Promise<void> => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'knowledge-parts-'));
    try {
      let builds = 0;
      const derive = (store: KnowledgePartCache, part: string, input: unknown): Promise<{ build: number; input: unknown }> =>
        store.derive(part, input, (): { build: number; input: unknown } => ({ build: ++builds, input }));
      const cache = new KnowledgePartCache('algorithm-1', directory, true);
      const first = await derive(cache, 'example:first', { column: 'time' });
      const second = await derive(cache, 'example:second', { column: 'enum' });
      expect(await derive(cache, 'example:first', { column: 'time' })).toEqual(first);
      expect(await derive(cache, 'example:second', { column: 'enum' })).toEqual(second);
      expect(builds).toBe(2);
      await derive(cache, 'example:first', { column: 'changed' });
      expect(await derive(cache, 'example:second', { column: 'enum' })).toEqual(second);
      expect(builds).toBe(3);
      await derive(new KnowledgePartCache('algorithm-2', directory, true), 'example:first', {
        column: 'time',
      });
      expect(builds).toBe(4);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects corrupt cache bytes and has a cache-independent reference execution', async (): Promise<void> => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'knowledge-parts-corrupt-'));
    try {
      let builds = 0;
      const cache = new KnowledgePartCache('algorithm', directory, true);
      const build = (): { complete: string; values: number[] } => {
        builds++;
        return { complete: '原文😀', values: [1, 2] };
      };
      const expected = await cache.derive('module', {}, build);
      const file = path.join(directory, (await readdir(directory))[0]);
      const record: { value: ReturnType<typeof build> } = JSON.parse(await readFile(file, 'utf8'));
      record.value.complete = 'corrupt';
      await writeFile(file, JSON.stringify(record));
      expect(await cache.derive('module', {}, build)).toEqual(expected);
      expect(builds).toBe(2);
      const uncached = new KnowledgePartCache('algorithm', directory, false);
      expect(await uncached.derive('module', {}, build)).toEqual(expected);
      expect(builds).toBe(3);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('local-authoring-output-sync', (): void => {
  it('preserves equal output bytes and mtime while pruning only the owned stale files', async (): Promise<void> => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'knowledge-sync-'));
    try {
      const tree = path.join(root, 'owned');
      const stable = path.join(tree, 'a.json');
      await syncGeneratedTree(
        tree,
        new Map([
          ['a.json', 'first'],
          ['nested/stale.md', 'stale'],
        ]),
      );
      const old = new Date('2001-01-01T00:00:00Z');
      await utimes(stable, old, old);
      await writeFile(path.join(root, 'authored.md'), 'keep');
      await syncGeneratedTree(
        tree,
        new Map([
          ['a.json', 'first'],
          ['new.json', 'second'],
        ]),
      );
      expect((await stat(stable)).mtimeMs).toBe(old.getTime());
      await expect(readFile(path.join(tree, 'nested/stale.md'))).rejects.toThrow();
      expect(await readFile(path.join(root, 'authored.md'), 'utf8')).toBe('keep');
      expect(await readFile(path.join(tree, 'new.json'), 'utf8')).toBe('second');
      await syncGeneratedTree(tree, new Map([['a.json', 'changed']]));
      expect(await readFile(stable, 'utf8')).toBe('changed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects escaping paths and symlink parents without touching outside content', async (): Promise<void> => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'knowledge-sync-safe-'));
    try {
      const tree = path.join(root, 'owned');
      const outside = path.join(root, 'outside');
      await mkdir(tree);
      await mkdir(outside);
      await writeFile(path.join(outside, 'keep'), 'untouched');
      await symlink(outside, path.join(tree, 'linked'), 'dir');
      await expect(syncGeneratedTree(tree, new Map([['../outside/keep', 'bad']]))).rejects.toThrow(
        'Invalid generated',
      );
      await expect(syncGeneratedTree(tree, new Map([['linked/keep', 'bad']]))).rejects.toThrow(
        'symlink',
      );
      expect(await readFile(path.join(outside, 'keep'), 'utf8')).toBe('untouched');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('local-authoring-finish-edit', (): void => {
  const root = mkdtempSync(path.join(tmpdir(), 'finish-edit-'));
  const skill = path.join(root, 'skill');
  const target = path.join(root, 'data-formats-and-compute.json');
  const snapshots: string[] = [];
  const fieldAt = '/sections/10/components/2/props/columns/1/field';
  interface EditSnapshot { file: string; folder: string; sha256: string }
  interface EditReceipts {
    snapshot: EditSnapshot;
    'finish-edit': {
      snapshot: EditSnapshot;
      scope: {
        ok: boolean;
        unexpectedCount: number;
        unexpectedPaths: string[];
        changedPaths: string[];
      };
      validation: { exitCode: number; receipt: { ok: boolean; errors: object[] } };
      error?: string;
    };
  }
  interface EditedPage {
    dataSources: { 'numv-sample': { source: { rows: Array<{ amount: number | boolean }> } } };
    meta: { title: string };
    sections: Array<{
      components: Array<{
        props: { columns: Array<{ field: { format: string; data?: string; field?: string } }> };
      }>;
    }>;
  }

  function cli<K extends keyof EditReceipts>(
    command: K,
    args: string[],
  ): { code: number | null; receipt: EditReceipts[K] } {
    const result = spawnSync(
      process.execPath,
      [path.join(skill, 'scripts/cli.mjs'), command, ...args],
      { cwd: root, encoding: 'utf8' },
    );
    const receipt: EditReceipts[K] & { snapshot?: EditSnapshot } = JSON.parse(
      result.stdout || result.stderr,
    );
    if (receipt.snapshot) {
      snapshots.push(receipt.snapshot.folder);
    }
    return { code: result.status, receipt };
  }
  function baseline(): EditSnapshot {
    cpSync('pages/capabilities/data/data-formats-and-compute.json', target);
    const result = cli('snapshot', [target]).receipt;
    snapshots.push(result.folder);
    return result;
  }
  function edit(): EditedPage {
    const page: EditedPage = JSON.parse(readFileSync(target, 'utf8'));
    page.sections[10].components[2].props.columns[1].field.format = 'number-1';
    writeFileSync(target, JSON.stringify(page, null, 2));
    return page;
  }
  function finish(
    base: { file: string; sha256: string },
    more: string[] = [],
  ): ReturnType<typeof cli<'finish-edit'>> {
    return cli('finish-edit', [
      '--page',
      target,
      '--baseline',
      base.file,
      '--baseline-sha256',
      base.sha256,
      '--allow',
      fieldAt,
      '--expected-layout',
      'dashboard',
      ...more,
    ]);
  }
  beforeAll((): void =>
    cpSync('metriccanvas-authoring/skill/metriccanvas-local-authoring', skill, { recursive: true }),
  );
  afterAll((): void => {
    for (const folder of snapshots) {
      rmSync(folder, { recursive: true, force: true });
    }
    rmSync(root, { recursive: true, force: true });
  });
  it('仓外一次返回范围比较、冻结产物和完整校验，数字写法/键序不触发伪差异', (): void => {
    const base = baseline();
    edit();
    const bytes = readFileSync(target);
    const result = finish(base);
    expect(result.code).toBe(0);
    expect(result.receipt).toMatchObject({
      status: 'static-verified',
      intent: 'not-assessed',
      runtime: 'not-assessed',
      scope: { ok: true, unexpectedCount: 0, changedPaths: [`${fieldAt}/format`] },
      validation: { exitCode: 0, receipt: { ok: true } },
      snapshotIntact: true,
      currentMatchesSnapshot: true,
    });
    expect(readFileSync(result.receipt.snapshot.file)).toEqual(bytes);
    expect(readFileSync(target)).toEqual(bytes);
  });
  it('范围外修改即使页面合法也拒绝，保留候选快照', (): void => {
    const base = baseline();
    const page = edit();
    page.meta.title = 'unwanted';
    writeFileSync(target, JSON.stringify(page));
    const result = finish(base);
    expect(result.code).toBe(1);
    expect(result.receipt.scope.unexpectedPaths).toContain('/meta/title');
    expect(result.receipt.validation.receipt.ok).toBe(true);
    expect(readFileSync(result.receipt.snapshot.file, 'utf8')).toContain('unwanted');
  });
  it('允许范围内非法格式仍被完整产品校验拒绝', (): void => {
    const base = baseline();
    const page = edit();
    page.sections[10].components[2].props.columns[1].field.format = 'invented';
    writeFileSync(target, JSON.stringify(page));
    const result = finish(base);
    expect(result.code).toBe(1);
    expect(result.receipt.scope.ok).toBe(true);
    expect(result.receipt.validation.exitCode).toBe(1);
    expect(result.receipt.validation.receipt.errors.length).toBeGreaterThan(0);
  });
  it('不接受变化的原件身份', (): void => {
    const base = baseline();
    edit();
    const result = finish({ ...base, sha256: '0'.repeat(64) });
    expect(result.code).toBe(2);
    expect(result.receipt.error).toContain('Baseline identity mismatch');
  });
  it('不能用页面根作为允许范围绕过局部检查', (): void => {
    const base = baseline();
    edit();
    const result = finish(base, ['--allow', '/']);
    expect(result.code).toBe(2);
    expect(result.receipt.error).toContain('non-root');
  });
  it('非法JSON仍冻结失败现场，比较和完整校验均不通过', (): void => {
    const base = baseline();
    writeFileSync(target, '{invalid');
    const result = finish(base);
    expect(result.code).toBe(1);
    expect(result.receipt.scope.ok).toBe(false);
    expect(result.receipt.validation.exitCode).toBe(1);
    expect(readFileSync(result.receipt.snapshot.file, 'utf8')).toBe('{invalid');
  });
  it('类型和数组顺序变化不会被数值/文本等价掩盖', (): void => {
    const base = baseline();
    const page = edit();
    page.sections[10].components[2].props.columns.reverse();
    writeFileSync(target, JSON.stringify(page));
    const result = finish(base);
    expect(result.code).toBe(1);
    expect(result.receipt.scope.unexpectedCount).toBeGreaterThan(0);
  });
  it.each(['target', 'snapshot'])('校验期间%s变化时不返回成功回执', async (mode): Promise<void> => {
    const base = baseline();
    edit();
    let captured = '';
    const stdoutWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array): boolean => {
      captured += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await runFinishEditCli(
        [
          '--page',
          target,
          '--baseline',
          base.file,
          '--baseline-sha256',
          base.sha256,
          '--allow',
          fieldAt,
          '--expected-layout',
          'dashboard',
        ],
        {
          afterSnapshot: (snapshotFile): void => {
            const victim = mode === 'target' ? target : snapshotFile;
            chmodSync(victim, 0o644);
            appendFileSync(victim, '\n');
          },
        },
      );
      const receipt: {
        snapshot?: EditSnapshot;
        currentMatchesSnapshot: boolean;
        snapshotIntact: boolean;
      } = JSON.parse(captured);
      if (receipt.snapshot) {
        snapshots.push(receipt.snapshot.folder);
      }
      expect(code).toBe(1);
      expect(receipt[mode === 'target' ? 'currentMatchesSnapshot' : 'snapshotIntact']).toBe(false);
    } finally {
      process.stdout.write = stdoutWrite;
    }
  });
  it('布尔true不与数值1视为相同的范围外数据', (): void => {
    baseline();
    const original: EditedPage = JSON.parse(readFileSync(target, 'utf8'));
    original.dataSources['numv-sample'].source.rows[0].amount = 1;
    writeFileSync(target, JSON.stringify(original));
    const base = cli('snapshot', [target]).receipt;
    snapshots.push(base.folder);
    const page = edit();
    page.dataSources['numv-sample'].source.rows[0].amount = true;
    writeFileSync(target, JSON.stringify(page));
    const result = finish(base);
    expect(result.code).toBe(1);
    expect(result.receipt.scope.unexpectedPaths).toContain(
      '/dataSources/numv-sample/source/rows/0/amount',
    );
  });
  it('两个明确目标允许一次验收，保留各自差异路径', (): void => {
    const base = baseline();
    const page = edit();
    page.sections[10].components[2].props.columns[2].field = {
      data: 'main',
      field: 'rate',
      format: 'percent-1',
    };
    writeFileSync(target, JSON.stringify(page));
    const second = '/sections/10/components/2/props/columns/2/field';
    const result = finish(base, ['--allow', second]);
    expect(result.code).toBe(0);
    expect(result.receipt.scope.changedPaths).toEqual([`${fieldAt}/format`, second]);
  });
});

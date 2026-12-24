import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import { inspectPageDocument } from '../tools/scripts/local-authoring/local-authoring-validator';
import { versionPolicy } from '../packages/page/src/version';

const root = resolve('.');
const folder = mkdtempSync(join(tmpdir(), 'repair-page-test-'));
const script = resolve('.agents/skills/repair-page-metadata/scripts/inspect-page-metadata.ts');
const standaloneValidator = resolve(
  'metriccanvas-authoring/skill/metriccanvas-local-authoring/scripts/cli.mjs',
);
interface NavigationFixture {
  id: string;
  schemaVersion: string;
  sections: {
    0: {
      components: {
        0: {
          props: {
            actions: {
              0: {
                navigate: {
                  href: string;
                  query?: Record<
                    string,
                    { source: string; field?: string; id?: string; part?: string }
                  >;
                };
              };
            };
          };
        };
      };
    };
  };
}

const sample: NavigationFixture = JSON.parse(
  readFileSync('packages/page/fixtures/contract-valid/url-navigation-page.json', 'utf8'),
);
afterAll((): void => rmSync(folder, { recursive: true, force: true }));

function run(args: string[], entrypoint = script): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, ['--import', 'tsx', entrypoint, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 15_000,
  });
}

function fixture(name: string, document: unknown = sample): string {
  const directory = mkdtempSync(join(folder, 'case-'));
  const file = join(directory, name);
  writeFileSync(file, JSON.stringify(document));
  return file;
}

describe('repair-page-metadata real CLI', (): void => {
  it('starts against current product exports and accepts external URL navigation without target pages', (): void => {
    const file = fixture(`${sample.id}.json`);
    const before = readFileSync(file);
    const result = run([file]);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      scope: 'file',
      summary: { files: 1, passed: 1, failed: 0, errors: 0 },
    });
    expect(readFileSync(file)).toEqual(before);
  });

  it.each([true, false])(
    'shares ordered static diagnostics with the standalone validator (valid=%s)',
    (valid): void => {
      const file = fixture(valid ? `${sample.id}.json` : 'wrong-name.json');
      const repository = run([file]);
      const standalone = spawnSync(process.execPath, [standaloneValidator, 'validate', file], {
        encoding: 'utf8',
        timeout: 15_000,
      });
      expect(repository.status, repository.stderr).toBe(valid ? 0 : 1);
      expect(standalone.status, standalone.stderr).toBe(repository.status);
      expect(JSON.parse(standalone.stdout).errors).toEqual(
        JSON.parse(repository.stdout).results[0].errors,
      );
    },
  );

  it.each(['filename', 'version', 'url', 'binding'])(
    'keeps product ordered errors for %s',
    (mode): void => {
      const page = structuredClone(sample);
      page.schemaVersion = versionPolicy.current;
      if (mode === 'version') {
        page.schemaVersion = `${versionPolicy.major}.999`;
        Object.assign(page, { futureFeature: true });
      }
      if (mode === 'url') {
        page.sections[0].components[0].props.actions[0].navigate = { href: 'javascript:alert(1)' };
      }
      if (mode === 'binding') {
        page.sections[0].components[0].props.actions[0].navigate = {
          href: '/outside',
          query: { p: { source: 'row', field: 'absent' } },
        };
      }
      const name = mode === 'filename' ? 'wrong-name.json' : `${page.id}.json`;
      const expected = inspectPageDocument(name, page);
      expect(expected.length).toBeGreaterThan(0);
      const result = run([fixture(name, page)]);
      expect(result.status, result.stderr).toBe(1);
      expect(JSON.parse(result.stdout).results[0].errors).toEqual(expected);
    },
  );

  it('reports invalid JSON without changing its original bytes', (): void => {
    const file = fixture('broken.json');
    writeFileSync(file, '{ invalid');
    const result = run([file]);
    expect(result.status, result.stderr).toBe(1);
    expect(JSON.parse(result.stdout).results[0].errors).toMatchObject([
      { type: 'SCHEMA_ERROR', path: '/' },
    ]);
    expect(readFileSync(file, 'utf8')).toBe('{ invalid');
  });

  it('counts failed documents separately from ordered diagnostics across a directory', (): void => {
    const directory = mkdtempSync(join(folder, 'summary-'));
    const invalid = { schemaVersion: versionPolicy.current };
    const errors = inspectPageDocument('bad-name.json', invalid);
    expect(errors.length).toBeGreaterThan(1);
    mkdirSync(join(directory, 'nested'));
    writeFileSync(join(directory, 'bad-name.json'), JSON.stringify(invalid));
    writeFileSync(join(directory, 'nested', `${sample.id}.json`), JSON.stringify(sample));
    const result = run([directory]);
    expect(result.status, result.stderr).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      scope: 'directory',
      summary: { files: 2, passed: 1, failed: 1, errors: errors.length },
      results: [
        { file: 'bad-name.json', valid: false, errorCount: errors.length, errors },
        { file: `nested/${sample.id}.json`, valid: true, errorCount: 0, errors: [] },
      ],
    });
  });

  it('recursively discovers nested pages and rejects cross-directory duplicate IDs', (): void => {
    const directory = mkdtempSync(join(folder, 'tree-'));
    mkdirSync(join(directory, 'nested'));
    writeFileSync(join(directory, 'nested', `${sample.id}.json`), JSON.stringify(sample));
    const first = run([directory]);
    expect(first.status, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout).results[0].file).toBe(`nested/${sample.id}.json`);
    writeFileSync(join(directory, `${sample.id}.json`), JSON.stringify(sample));
    const duplicate = run([directory]);
    expect(duplicate.status).toBe(2);
    expect(JSON.parse(duplicate.stderr).error).toContain('重复页面 ID');
  });

  it.each(['missing', 'empty', 'extension', 'arguments'])(
    'returns invocation error for %s',
    (mode): void => {
      let args = [join(folder, 'absent.json')];
      if (mode === 'empty') {
        args = [mkdtempSync(join(folder, 'empty-'))];
      }
      if (mode === 'extension') {
        args = [fixture('page.txt')];
      }
      if (mode === 'arguments') {
        args = [fixture(`${sample.id}.json`), 'unexpected'];
      }
      const result = run(args);
      expect(result.status).toBe(2);
      expect(JSON.parse(result.stderr).error).toBeTruthy();
    },
  );
});

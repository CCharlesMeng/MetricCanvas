import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { analyze, scan } from '../check-coding-standard.mjs';

function positions(rule, source, file = 'helper.ts') {
  const rows = scan(new Map([[file, source]])).filter((item) => item.rule === rule);
  assert.ok(rows.every((row) => row.level === 'hint' && row.file === file));
  return rows.map(({ line, col, detail }) => [line, col, detail]);
}

test('v15 P.02 compares simple JSDoc parameter names at the original offsets', () => {
  const code = [
    '/**',
    ' * @param {string} [old] - description',
    ' * @param valid',
    ' */',
    'function load(current: string, valid = true) {}',
  ].join('\r\n');
  assert.deepEqual(positions('doc-parameter', code), [[2, 21, '']]);
  const component = `<script lang="ts">\n${code}\n</script>`;
  assert.deepEqual(positions('doc-parameter', component, 'View.svelte'), [[3, 21, '']]);
  assert.deepEqual(positions('doc-parameter', '/** @param stale */\nfunction f() {}', 'a.js'), [
    [1, 12, ''],
  ]);
  assert.deepEqual(
    analyze('helper.ts', code).filter((r) => r.rule === 'doc-parameter'),
    [],
  );
});

test('v15 P.02 skips inherited, nested, example, overload and destructuring documentation', () => {
  for (const declaration of [
    '/** @param item */\nfunction f(item) {}',
    '/** @param {object} item */\nfunction f({ key }) {}',
    '/** @param item.key */\nfunction f(obj) {}',
    '/** @inheritDoc\n * @param other */\nfunction f(actual) {}',
    '/** @example\n * @param other */\nfunction f(actual) {}',
    '/** @callback Example\n * @param other */\nfunction f(actual) {}',
    '/** @overload\n * @param other */\nfunction f(actual) {}',
    'function f(alias: string): void;\n/** @param alias */\nfunction f(value: string) {}',
    '/** @param ...rest */\nfunction f(...rest: string[]) {}',
  ]) {
    assert.deepEqual(positions('doc-parameter', declaration), [], declaration);
  }
});

test('v15 P.05 groups named exports by async mode and reports style transitions once', () => {
  const declarations = [
    'export function start() {}',
    'export const next = () => 1;',
    'export const last = () => 2;',
    'export const alt = function () {};',
    'export const run = async () => 3;',
    'export async function finish() {}',
  ].join('\n');
  assert.deepEqual(positions('export-function-style', declarations), [
    [2, 14, 'declaration/arrow'],
    [4, 14, 'declaration/expression'],
    [6, 23, 'arrow/declaration'],
  ]);
});

test('v15 P.05 preserves binding, overload, receiver, component and default export distinctions', () => {
  for (const declaration of [
    'const run = () => true;',
    'export let run = () => true;',
    'export const run: Fn = () => true;',
    'export const run = async () => true;',
    'export const View = () => null;',
    'export const run = function () { return () => this.x; };',
    'export const run = function () { return arguments.length; };',
    'export const run = function () { return new.target; };',
    'export const run = function () {}; new run();',
    'export default () => true;',
  ]) {
    assert.deepEqual(
      positions('export-function-style', `export function load() {}\n${declaration}`),
      [],
    );
  }
  for (const declaration of [
    'export function* stream() {}',
    'export default function run() {}',
    'export function map(this: Input) {}',
    'export function run(x: string): void; export function run(x: string) {}',
  ]) {
    assert.deepEqual(
      positions('export-function-style', `export const go = () => 1;\n${declaration}`),
      [],
    );
  }
});

test('v15 G.PRJ.04 reports config branch, dynamic key and environment without leaking values', () => {
  const script = [
    'const mode = process.env.MODE;',
    'if (mode) run();',
    'export default { [mode]: import.meta.env.SECRET ? 1 : 2 };',
  ].join('\n');
  assert.deepEqual(positions('dynamic-config', script, 'a/b/tool.build.config.mts'), [
    [1, 14, 'process.env'],
    [2, 1, 'if'],
    [3, 18, 'computed'],
    [3, 49, 'conditional'],
    [3, 26, 'import.meta.env'],
  ]);
  assert.deepEqual(positions('dynamic-config', script, 'tool.config.test.ts'), []);
  assert.deepEqual(positions('dynamic-config', script, 'src/config.ts'), []);
});

test('v15 G.PRJ.04 avoids wrappers, shadowing, constant keys and unrelated property names', () => {
  const script = [
    'const process = { env: { mode: true } };',
    'export default defineConfig({',
    '  ["scope"]: process.env.mode,',
    '  [1]: service.env,',
    '  cwd: resolve(import.meta.url),',
    '});',
  ].join('\n');
  assert.deepEqual(positions('dynamic-config', script, 'tool.config.js'), []);
  assert.deepEqual(positions('dynamic-config', 'export default process.env;', 'tool.config.js'), [
    [1, 16, 'process.env'],
  ]);
});

test('v15 P.12 distinguishes source test entries, test folders, fixtures and tooling', () => {
  for (const file of ['apps/platform/src/run.spec.ts', 'packages/ui/src/table/a.test.jsx']) {
    assert.deepEqual(positions('source-test-entry', 'run();', file), [[1, 1, '']]);
  }
  for (const file of [
    'tools/scripts/run.test.mjs',
    'tests/run.test.ts',
    'packages/ui/tests/feature/run.test.ts',
    'packages/ui/src/tests/run.test.ts',
    'packages/ui/src/__tests__/run.test.ts',
    'packages/ui/src/fixtures/run.test.ts',
    'packages/ui/src/test-helper.ts',
    'packages/ui/src/run.test.d.ts',
  ]) {
    assert.deepEqual(positions('source-test-entry', 'run();', file), []);
  }
});

test('v15 P.02 ignores detached docs and inline inheritance tags', () => {
  for (const prefix of ['/** {@inheritDoc}\n * @param before */\n', '/** @param before */\n\n']) {
    assert.deepEqual(positions('doc-parameter', `${prefix}function f(after) {}`), []);
  }
});

test('v15 G.PRJ.04 recognizes literal index access and conservatively excludes local process bindings', () => {
  for (const code of [
    'import process = require("local"); const val = process.env.MODE;',
    'const factory = function process(){ return process.env.MODE; };',
    'const factory = class process { get mode(){ return process.env.MODE; } };',
  ]) {
    assert.deepEqual(positions('dynamic-config', code, 'tool.config.ts'), [], code);
  }
  const code = 'const mode = process["env"].MODE;';
  assert.deepEqual(positions('dynamic-config', code, 'tool.config.js'), [[1, 14, 'process.env']]);
});

export function verifyModuleCli(run, cwd) {
  const file = 'sample.config.ts';
  const config = join(cwd, file);
  writeFileSync(config, 'export default process.env;');
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    JSON.parse(result.stdout).hints.map((row) => [row.rule, row.file, row.line, row.col]),
    [['dynamic-config', file, 1, 16]],
  );
  rmSync(config);
}

test('v21 P.11 lists deployment build options separately from conditional debug choices', () => {
  const direct = [
    'export default defineConfig({',
    '  build: { minify: false, sourcemap: "hidden" },',
    '  test: { minify: false, sourcemap: true },',
    '});',
  ].join('\n');
  assert.deepEqual(positions('distribution-options', direct, 'packages/embed/vite.config.ts'), [
    [2, 12, 'build/minify-off'],
    [2, 27, 'build/map-hidden'],
  ]);
  const guarded = [
    'function resolveBuildConfig(debug: boolean) {',
    '  return {',
    '    outDir: "distribution",',
    '    ...(debug ? { minify: false, sourcemap: true } : {}),',
    '  };',
    '}',
  ].join('\n');
  assert.deepEqual(positions('distribution-options', guarded, 'apps/platform/vite.config.ts'), [
    [4, 19, 'conditional/minify-off'],
    [4, 34, 'conditional/map-on'],
  ]);
  for (const file of ['apps/playground/vite.config.ts', 'tools/build/vite.config.ts']) {
    assert.deepEqual(positions('distribution-options', direct, file), []);
  }
  const normal = 'export default defineConfig({ build: { minify: true, sourcemap: false } });';
  assert.deepEqual(positions('distribution-options', normal, 'packages/embed/vite.config.ts'), []);
});

test('v21 P.11 does not treat unrelated return objects or plugin options as distribution switches', () => {
  const source = [
    'function other() { return {outDir: "tmp", minify: false}; }',
    'export default defineConfig({ plugins: [{ minify: false, sourcemap: "inline" }] });',
  ].join('\n');
  assert.deepEqual(positions('distribution-options', source, 'apps/platform/vite.config.ts'), []);
});

test('v22 G.CMT.04 locates explicit late file metadata without requiring or rewriting a header', () => {
  const source = [
    '#!/usr/bin/env node',
    '// SPDX-License-Identifier: MIT',
    'run();',
    '// SPDX-FileCopyrightText: Synthetic fixture',
    '/* SPDX-License-Identifier: MIT */',
    "const sample = '// SPDX-License-Identifier: MIT';",
    '// Example mentioning SPDX-License-Identifier: MIT',
  ].join('\n');
  assert.deepEqual(positions('late-file-notice', source, 'tool.mjs'), [
    [4, 1, 'copyright'],
    [5, 1, 'license'],
  ]);
  assert.deepEqual(positions('late-file-notice', '/** Documentation */\nrun();'), []);
  assert.deepEqual(positions('late-file-notice', '// No file tag\nrun();'), []);
});

test('v22 G.OTH.04 reports documentation tag positions and omits identities and examples', () => {
  const source = [
    '/**',
    ' * @author SyntheticFixtureLabel',
    ' */',
    'export function start() {}',
    '/** @example',
    ' * @author NotARecord',
    ' */',
    'export function next() {}',
    "const text = '/** @author NotARecord */';",
    '// @author NotARecord',
    'run();',
  ].join('\n');
  assert.deepEqual(positions('author-metadata', source), [[2, 4, '']]);
  assert.doesNotMatch(
    JSON.stringify(scan(new Map([['probe.ts', source]]))),
    /SyntheticFixtureLabel|NotARecord/,
  );
});

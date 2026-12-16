import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyze, reviewInventory, scan } from '../check-coding-standard.mjs';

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

function importCase(source, files) {
  const tree = new Map([['probe.ts', source]]);
  for (const file of files) {
    tree.set(file, 'export const f = 1;');
  }
  return scan(tree)
    .filter((row) => row.rule === 'import-case')
    .map(({ file, line, col, level }) => [file, line, col, level]);
}

for (const [suffix, file] of [
  ['mjs', 'Foo.mts'],
  ['cjs', 'Foo.cts'],
  ['js', 'Foo.ts'],
]) {
  test(`v23 G.NAM.07 resolves runtime suffix ${suffix} against the unique typed source`, () => {
    const source = `import { f } from "./foo.${suffix}";`;
    assert.deepEqual(importCase(source, [file]), [['probe.ts', 1, 19, 'hint']]);
    assert.deepEqual(importCase(source, [file.toLowerCase()]), []);
    assert.deepEqual(importCase(source, [file, file.toUpperCase()]), []);
    assert.deepEqual(importCase(source, [file, `foo.${suffix}`]), []);
    assert.deepEqual(importCase(source, ['Foo.tsx', 'Foo.ts']), []);
  });
}

test('v23 G.NAM.07 keeps runtime matches and does not cross module kinds', () => {
  assert.deepEqual(importCase('import("./foo.cjs");', ['Foo.mts']), []);
  assert.deepEqual(importCase('export * from "./foo.mjs";', ['Foo.cts']), []);
  assert.deepEqual(importCase('import("./foo.cjs");', ['Foo.cjs', 'foo.cts']), [
    ['probe.ts', 1, 8, 'hint'],
  ]);
});

for (const [label, code] of [
  ['imports', 'import {\n  first,\n  second\n} from "pkg";'],
  ['arrays', 'const values = [\n  first,\n  second\n];'],
  ['tuples', 'type Pair = [\n  string,\n  string\n];'],
  ['exports', 'export {\n  first,\n  second\n};'],
]) {
  test(`v23 G.FMT.11 checks multi-line ${label} at the last element`, () => {
    assert.deepEqual(positions('trailing-comma', code), [[3, 3, '']]);
    assert.deepEqual(positions('trailing-comma', code.replace(/\n(?=[}\]])/, ',\r\n')), []);
    assert.deepEqual(positions('trailing-comma', code.replace(/\n(?=[}\]])/, '')), []);
  });
}

test('v23 G.FMT.11 preserves rest, omitted elements and comment boundaries', () => {
  for (const code of [
    'type List = [\n  ...string[]\n];',
    'type List = [\n  ...rest: string[]\n];',
    'const slots = [first,,\n];',
    'function run(\n  ...entries: number[]\n) {}',
    'export {\n  one, /* keep */\n};',
    'import {} from "pkg";',
  ]) {
    assert.deepEqual(positions('trailing-comma', code), [], code);
  }
  assert.deepEqual(positions('trailing-comma', 'export {\r\n  first /* ref */\r\n};'), [
    [2, 3, ''],
  ]);
});

test('v23 G.FMT.09 covers loop bodies while preserving explicit blocks', () => {
  assert.deepEqual(positions('control-braces', 'do work(); while (ready);'), [[1, 4, '']]);
  assert.deepEqual(positions('control-braces', 'for await (const entry of records) go(entry);'), [
    [1, 36, ''],
  ]);
  assert.deepEqual(positions('control-braces', 'do { work(); } while (ready);'), []);
  assert.deepEqual(positions('control-braces', 'for await (const x of xs) { go(x); }'), []);
});

test('v23 G.FMT.04 and G.FMT.05 preserve object and chain thresholds', () => {
  assert.deepEqual(positions('object-property-lines', 'const v = {a,b,c,d,e};'), [[1, 11, '']]);
  assert.deepEqual(positions('method-chain-line', 'o.a().b().c().d().e();'), [[1, 1, '']]);
  assert.deepEqual(positions('method-chain-line', 'o.a().b().c().d()\n.e();'), []);
});

test('v23 G.FMT.08 marks each ternary token once and retains binary spacing checks', () => {
  assert.deepEqual(positions('operator-space', 'const value = ready?1:2;'), [
    [1, 20, '?'],
    [1, 22, ':'],
  ]);
  assert.deepEqual(positions('operator-space', 'a ?b: c;'), [
    [1, 3, '?'],
    [1, 5, ':'],
  ]);
  assert.deepEqual(positions('operator-space', 'const value = x+y;'), [[1, 16, '']]);
  const component = '<script lang="ts"></script>\r\n<p>{ok?1:2}</p>';
  assert.deepEqual(positions('operator-space', component, 'View.svelte'), [
    [2, 7, '?'],
    [2, 9, ':'],
  ]);
  assert.deepEqual(
    analyze('probe.ts', 'ok?1:2;').filter((r) => r.rule === 'operator-space'),
    [],
  );
});

test('v23 project arrow spacing checks both sides without treating type arrows as expressions', () => {
  assert.deepEqual(positions('operator-space', 'const f = (x: number)=>x;'), [[1, 22, 'arrow']]);
  assert.deepEqual(positions('operator-space', 'x =>x;'), [[1, 3, 'arrow']]);
  assert.deepEqual(positions('operator-space', 'x=> x;'), [[1, 2, 'arrow']]);
  for (const code of [
    'type F = (x?: number)=>void;',
    'const fn = <T,>(x: T) => x;',
    'const v = obj?.field ?? 1;',
    'const v = a\n  ? b\n  : c;',
    'const fn = x /* left */=>/* right */ x;',
    'const v = a/* ok */?/* one */b : c;',
  ]) {
    assert.deepEqual(positions('operator-space', code), [], code);
  }
});

for (const [rule, code, column, valid] of [
  ['call-name-space', 'run (item);', 5, 'run(/* keep */ item);'],
  ['call-name-space', 'function run () {}', 14, 'const f = function () {};'],
  ['keyword-space', 'if (x) {}else {}', 10, 'if (x) {} /* gap */ else {}'],
  ['keyword-space', 'try {}catch { recover(); }', 7, 'try {} catch { recover(); }'],
  ['brace-space', 'if (x){}', 7, 'if (x) {}'],
  ['brace-space', 'function run(){}', 15, 'function run() {}'],
  ['brace-space', 'function run() { return{}; }', 24, 'run({ a: [{ b }] });'],
  ['separator-before-space', 'run(a , b);', 7, 'run(a /* keep */, b);'],
  ['separator-before-space', 'run() ;', 7, 'run();'],
  ['array-inner-space', 'const a = [ x ];', 11, 'const a = [x];'],
  ['array-inner-space', 'const a = [x, ];', 15, 'const a = [x,\n];'],
]) {
  test(`v23 G.FMT.08 checks horizontal space in ${code}`, () => {
    assert.deepEqual(positions(rule, code), [[1, column, '']]);
    assert.deepEqual(positions(rule, valid), []);
  });
}

test('v26 G.EXP.04 isolates mixed arithmetic precedence and preserves explicit groups', () => {
  for (const [left, right] of [
    ['+', '*'],
    ['-', '/'],
    ['*', '**'],
    ['%', '+'],
  ]) {
    const source = `x ${left} y ${right} z;`;
    const inner = left === '%' ? left : right;
    assert.deepEqual(positions('arithmetic-grouping', source), [
      [1, source.indexOf(inner) + 1, ''],
    ]);
  }
  for (const code of [
    'x + (y * z);',
    '(x + y) * z;',
    'x + y - z;',
    'x * y % z;',
    'x + y === z;',
    'a && b < c;',
  ]) {
    assert.deepEqual(positions('arithmetic-grouping', code), []);
  }
});

test('v26 G.EXP.04 reports the update token only when combined with another operation', () => {
  for (const source of ['y + x++;', '(x++) * 2;', 'x === --y;', 'x && ++y;']) {
    assert.deepEqual(positions('mixed-update', source), [[1, source.search(/\+\+|--/) + 1, '']]);
  }
  for (const source of ['let a = x++;', 'a = x++;', 'x++; --y;', 'a + fn(() => x++);']) {
    assert.deepEqual(positions('mixed-update', source), []);
  }
});

test('v31 G.EXP.03 follows template substitutions and object initializers', () => {
  for (const source of [
    'a ? `value ${b ? x : y}` : z;',
    'a ? { value: b ? x : y } : z;',
    'a ? { ...{ value: b ? x : y } } : z;',
    'a ? { [b ? x : y]: 1 } : z;',
    '`value ${b ? x : y}` ? x : z;',
  ]) {
    assert.deepEqual(positions('indirect-ternary', source), [[1, source.indexOf('b ?') + 3, '']]);
  }
  for (const source of [
    '`sibling ${a ? x : y} ${b ? x : y}`;',
    '({ a: a ? x : y, b: b ? x : y });',
    'a ? { value: () => b ? x : y } : z;',
    'a ? { get value() { return b ? x : y; } } : z;',
    'a ? class { value = b ? x : y; } : z;',
    'a ? (b ? x : y) : z;',
  ]) {
    assert.deepEqual(positions('indirect-ternary', source), []);
  }
  const component = '<p>\r\n{a ? `v ${b ? x : y}` : z}</p>';
  assert.deepEqual(positions('indirect-ternary', component, 'Panel.svelte'), [[2, 13, '']]);
});

test('v26 G.EXP.03 reports indirect nested conditionals without duplicating direct hard cases', () => {
  for (const source of [
    'a ? f(b ? x : y) : z;',
    'a ? z : 1 + (b ? x : y);',
    '(f(b ? x : y)) ? x : z;',
  ]) {
    assert.deepEqual(positions('indirect-ternary', source), [[1, source.indexOf('b ?') + 3, '']]);
  }
  for (const source of [
    'a ? (b ? x : y) : z;',
    'a ? () => b ? x : y : z;',
    'f(a ? x : y,b ? x : y);',
  ]) {
    assert.deepEqual(positions('indirect-ternary', source), []);
  }
  const component = '<p>\r\n{a ? f(b ? x : y) : z}</p>';
  assert.deepEqual(positions('indirect-ternary', component, 'Panel.svelte'), [[2, 10, '']]);
});

test('v26 G.DCL.04 isolates assignment results passed through selected values', () => {
  for (const source of [
    'a = ok ? (b = 2) : x;',
    'let a = ok && (b = 2);',
    'a ??= ok || (b = 2);',
    'a = ok ?? (b = 2);',
  ]) {
    assert.deepEqual(positions('selected-assignment', source), [
      [1, source.indexOf('b =') + 3, ''],
    ]);
  }
  for (const code of [
    'a = (b = 2);',
    'a = (b = 2) && ok;',
    'a = (b = 2) ? x : y;',
    'a = ok ? () => b = 2 : x;',
    '[a = 1] = list;',
    'const { x = 2 } = data;',
  ]) {
    assert.deepEqual(positions('selected-assignment', code), []);
  }
});

function hardPositions(rule, source, file = 'helper.ts') {
  return analyze(file, source)
    .filter((row) => row.rule === rule)
    .map(({ line, col, level }) => [line, col, level]);
}

test('v31 G.DCL.04 follows erased TS wrappers and reports only the outermost assignment', () => {
  const rule = 'no-chained-assignment';
  for (const source of [
    'a = (b = 1) as number;',
    'a = (b = 1) satisfies number;',
    'a = (b = 1)!;',
    'a += <number>(b = 1);',
    'a = ((b = (c = 1) as number) satisfies number)!;',
  ]) {
    assert.deepEqual(hardPositions(rule, source), [[1, 1, 'hard']], source);
    assert.deepEqual(positions('selected-assignment', source), []);
  }
  const component = '<script lang="ts">\r\n  const a = (b = 1) as number;\r\n</script>';
  assert.deepEqual(hardPositions(rule, component, 'Demo.svelte'), [[2, 9, 'hard']]);
  for (const source of [
    'const a = (b as number);',
    'a = (() => (b = 1)) as Callback;',
    'const { a = 1 } = data as Input;',
    'a = ((b = 1) as number) + 2;',
  ]) {
    assert.deepEqual(hardPositions(rule, source), [], source);
  }
});

test('v31 G.DCL.04 keeps selected wrapped values advisory and respects short circuiting', () => {
  for (const source of [
    'a = (ok ? ((b = 2) as number) : x) satisfies number;',
    'a = ((ok && (b = 2)!) as number);',
    'const a = (ok ?? <number>(b = 2))!;',
  ]) {
    assert.deepEqual(positions('selected-assignment', source), [
      [1, source.indexOf('b =') + 3, ''],
    ]);
    assert.deepEqual(hardPositions('no-chained-assignment', source), []);
  }
  for (const source of [
    'a = ((b = 2) as number) && ok;',
    'a = (b = 2)! ? x : y;',
    'a = (ok ? () => (b = 2) as number : fn) satisfies Callback;',
  ]) {
    assert.deepEqual(positions('selected-assignment', source), []);
  }
});

test('v31 G.OBJ.05 recognizes wrapped methods and static keys without double counting Biome', () => {
  const rule = 'no-prototype-builtins';
  for (const method of ['hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable']) {
    for (const source of [
      `(obj.${method} as Predicate)(key);`,
      `(obj.${method} satisfies Predicate)(key);`,
      `obj.${method}!(key);`,
      `obj['${method}' as const](key);`,
      `obj[(('${method}' as const)!)](key);`,
    ]) {
      assert.deepEqual(hardPositions(rule, source), [[1, 1, 'hard']], source);
      const component = `<script lang="ts">\r\n  ${source}\r\n</script>`;
      assert.deepEqual(hardPositions(rule, component, 'Panel.svelte'), [[2, 3, 'hard']]);
    }
    const parenthesized = `obj[('${method}')](key);`;
    assert.deepEqual(hardPositions(rule, parenthesized, 'component.tsx'), [[1, 1, 'hard']]);
    assert.deepEqual(hardPositions(rule, parenthesized), []);
    assert.deepEqual(hardPositions(rule, `(obj.${method})(key);`), []);
    for (const source of [
      `(Object.prototype.${method} as Predicate).call(obj, key);`,
      `obj[key as '${method}'](key);`,
      `obj['other' as '${method}'](key);`,
      'Object.hasOwn(obj, key);',
    ]) {
      assert.deepEqual(hardPositions(rule, source, 'component.tsx'), [], source);
    }
  }
});

test('v31 G.OBJ.05 covers each TS call once across the actual Biome and R10 checks', (t) => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const scratch = join(root, '.scratch');
  mkdirSync(scratch, { recursive: true });
  const cwd = mkdtempSync(join(scratch, 'r10-method-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of ['biome.json', '.gitignore']) {
    copyFileSync(join(root, file), join(cwd, file));
  }
  const source = [
    'obj.hasOwnProperty(key);',
    "obj[('hasOwnProperty')](key);",
    'obj.hasOwnProperty!(key);',
    '(obj.hasOwnProperty as Predicate)(key);',
    "obj['hasOwnProperty' as const](key);",
    '(Object.prototype.hasOwnProperty as Predicate).call(obj, key);',
  ].join('\n');
  for (const file of ['sample.ts', 'sample.mts']) {
    writeFileSync(join(cwd, file), source);
    const result = spawnSync(
      join(root, 'node_modules/.bin/biome'),
      ['lint', '--error-on-warnings', '--reporter=json', file],
      {
        cwd,
        encoding: 'utf8',
      },
    );
    assert.equal(result.status, 1, result.stderr);
    const biome = JSON.parse(result.stdout)
      .diagnostics.filter((row) => row.category.endsWith('/noPrototypeBuiltins'))
      .map((row) => row.location.start.line);
    const local = hardPositions('no-prototype-builtins', source, file).map(([line]) => line);
    assert.deepEqual([...biome, ...local].sort(), [1, 2, 3, 4, 5]);
  }
});

test('v27 G.FMT.01 checks relative statement indentation without treating continued arguments as statements', () => {
  const source = 'function run() {\r\n    send(\r\n      value,\r\n    );\r\n  done();\r\n}';
  assert.deepEqual(positions('statement-indent', source), [[2, 5, '2']]);
  const component = '<script lang="ts">\n  function f() {\n  run();\n  }\n</script>';
  assert.deepEqual(positions('statement-indent', component, 'View.svelte'), [[3, 3, '4']]);
  for (const code of [
    'function f() { inline(); }',
    'if (ok) {\n  use(\n      x,\n  );\n}',
    'if (ok) {\n  const s = `a\n     b`;\n}',
    'if (ok) {\n  /* keep */ use();\n}',
    'function f() {\n   run();\n}',
  ]) {
    assert.deepEqual(positions('statement-indent', code), []);
  }
});

test('v27 G.FMT.03 and G.FMT.05 distinguish broken method calls from binary operators', () => {
  for (const dot of ['.', '?.']) {
    assert.deepEqual(positions('method-break', `read()${dot}\n  run();`), [[1, 7, '']]);
    assert.deepEqual(positions('method-break', `read()\n  ${dot}run();`), []);
  }
  for (const code of ['obj.\n  field;', 'read()./* keep */\n  run();', 'read().run();']) {
    assert.deepEqual(positions('method-break', code), []);
  }
});

test('v27 G.FMT.08 checks generic and optional invocation parentheses', () => {
  for (const code of [
    'a?. (1);',
    'a<T> (1);',
    'a?.<T> (1);',
    'function f<T> (x:T) {}',
    'new Type<T> ();',
  ]) {
    const offset = code.indexOf('(');
    assert.deepEqual(positions('call-name-space', code), [[1, offset + 1, '']]);
    assert.deepEqual(positions('call-name-space', code.replace(' (', '(')), []);
  }
  for (const code of [
    'function f<T> /* keep */ (x:T) {}',
    'const f = <T,> (x:T) => x;',
    'run?.\n  (1);',
  ]) {
    assert.deepEqual(positions('call-name-space', code), []);
  }
});

test('v27 G.FMT.11 checks binding lists and type parameters but excludes type arguments and rest bindings', () => {
  for (const code of [
    'const {\n  x\n} = data;',
    'const [\n  x\n] = data;',
    'type T<\n  X\n> = X;',
    'function f<\n  X\n>() {}',
  ]) {
    assert.deepEqual(positions('trailing-comma', code), [[2, 3, '']]);
    assert.deepEqual(positions('trailing-comma', code.replace(/\n(?=[}\]>])/, ',\n')), []);
  }
  for (const code of [
    'const [\n  ...rest\n] = data;',
    'const {\n  ...rest\n} = data;',
    'type A = Box<\n  X\n>;',
    'run<\n  X\n>();',
  ]) {
    assert.deepEqual(positions('trailing-comma', code), []);
  }
});

test('v27 G.TYP.04 uses raw escape spelling and leaves JSX attribute values intact', () => {
  for (const raw of ['"\\u0027"', '"\\x27"', '"\\\'"']) {
    assert.deepEqual(positions('single-quotes', `let x = ${raw};`), [[1, 9, '']]);
  }
  assert.deepEqual(positions('single-quotes', '"don\'t";'), []);
  assert.deepEqual(positions('single-quotes', '"\\\\\'";'), []);
  assert.deepEqual(positions('single-quotes', '<b title="x">{"x"}</b>', 'view.tsx'), [[1, 15, '']]);
});

test('v27 G.FMT.01 retains template attribute offsets and multiline statement headers', () => {
  const component =
    '<section>\n    <button onclick={() => {\n      run();\n    }}>OK</button>\n</section>';
  assert.deepEqual(positions('statement-indent', component, 'Panel.svelte'), []);
  assert.deepEqual(
    positions('statement-indent', component.replace('      run', '    run'), 'Panel.svelte'),
    [[3, 5, '6']],
  );
  const loop = 'for (const item of values\n  .filter(Boolean)) {\n  send(item);\n}';
  assert.deepEqual(positions('statement-indent', loop), []);
  const fn = 'function f():\n  | string\n  | null {\n  return null;\n}';
  assert.deepEqual(positions('statement-indent', fn), []);
});

test('v29 G.PRJ.02 counts names once per directory, including generated and non-source files', () => {
  const files = Array.from({ length: 48 }, (_, i) => `src/${i}.json`);
  files.push('src/a.ts', 'src/Assets/a.svg', 'src/Assets/a.svg', 'src/Assets/b.svg');
  const tree = new Map([['src/a.ts', '']]);
  assert.deepEqual(scan(tree, files), []);
  files.push('src/assets/c.svg');
  assert.deepEqual(
    scan(tree, files).map((r) => [r.rule, r.file, r.detail]),
    [['directory-size', 'src/', '51']],
  );
});

test('v29 G.PRJ.03 counts each line ending once, including a final unterminated line', () => {
  for (const sep of ['\n', '\r', '\r\n', '\u2028', '\u2029']) {
    const rows = sep.repeat(1999);
    assert.deepEqual(analyze('example.ts', `${rows}// end`), []);
    assert.deepEqual(analyze('example.ts', sep.repeat(2000)), []);
    assert.deepEqual(
      analyze('example.ts', `${sep.repeat(2000)}// end`).map((r) => [r.rule, r.detail]),
      [['max-file-lines', '2001']],
    );
  }
});

test('v29 G.CMT.03 retains pending delivery notes in type directives', () => {
  const tag = '// @ts-' + 'expect-error: TODO check version';
  assert.deepEqual(positions('review-todo', tag), [[1, 1, '']]);
  assert.deepEqual(positions('review-todo', 'const note = "TODO";'), []);
});

test('v29 G.AOD.05 keeps test component debugger review distinct from production hard findings', () => {
  const component = '<script>debugger;</script>';
  assert.deepEqual(positions('component-debugger', component, 'tests/App.svelte'), [[1, 9, '']]);
  assert.deepEqual(positions('component-debugger', component, 'apps/example/src/App.svelte'), []);
  assert.deepEqual(
    positions('component-debugger', '<script>"debugger";</script>', 'tests/App.svelte'),
    [],
  );
});

test('v29 G.EXP.02 G.AOD.05 G.CMT.02-TS exercise the actual Biome and R10 rule union', (t) => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const scratch = join(root, '.scratch');
  mkdirSync(scratch, { recursive: true });
  const cwd = mkdtempSync(join(scratch, 'r10-coverage-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of ['biome.json', '.gitignore']) {
    copyFileSync(join(root, file), join(cwd, file));
  }
  const prefix = 'packages/demo/src/';
  mkdirSync(join(cwd, prefix), { recursive: true });
  const extensions = ['ts', 'mts', 'js', 'mjs', 'cjs', 'cts', 'tsx', 'jsx'];
  const source = [
    '// @ts-' + 'ignore: example',
    'if (x == y) debugger;',
    'obj.hasOwnProperty(key);',
  ].join('\n');
  const tree = new Map(extensions.map((ext) => [`${prefix}example.${ext}`, source]));
  for (const [file, text] of tree) {
    writeFileSync(join(cwd, file), text);
  }
  const result = spawnSync(
    join(root, 'node_modules/.bin/biome'),
    ['lint', '--reporter=json', '--max-diagnostics=100', 'packages/'],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(result.status, 1, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.summary.diagnosticsNotPrinted, 0);
  const byFile = Map.groupBy(output.diagnostics, (r) => r.location.path);
  const fallback = Map.groupBy(scan(tree), (r) => r.file);
  for (const file of tree.keys()) {
    const biome = (byFile.get(file) ?? []).map((r) => r.category.split('/').at(-1));
    const own = (fallback.get(file) ?? []).map((r) => r.rule);
    for (const [upstream, local] of [
      ['noDoubleEquals', 'no-double-equals'],
      ['noDebugger', 'no-debugger'],
      ['noPrototypeBuiltins', 'no-prototype-builtins'],
      ['noTsIgnore', 'review-ts-ignore'],
    ]) {
      assert.ok(biome.includes(upstream) || own.includes(local), `${file}: ${upstream}`);
    }
  }
});

function inventory(sources) {
  const result = reviewInventory(new Map(Object.entries(sources)));
  assert.ok(result.hints.every((row) => row.level === 'hint'));
  return result;
}

test('v30 P.20 separates executable blocks, module references, JSON and event positions', () => {
  const file = 'packages/embed/examples/demo.html';
  const html = [
    '<!-- <script>ignore()</script> -->',
    '<SCRIPT type="module" SRC="./demo.js"></SCRIPT>',
    '<script type=application/json>{"item":"<button onclick=ignored>"}</script>',
    '<script type=module>',
    '  run();',
    '  next();',
    '</script>',
    '<button title="> onclick=no" ONCLICK="one();',
    'two()">Go</button>',
    '<script>const html = "<div oninput=ignore>";</script>',
    '<script src="app.js"></script>',
    '<script type="text/plain">ignore()</script>',
    '<textarea><button onclick="ignore"></button></textarea>',
    '<script id="vendor-library">external()</script>',
    '<script type="text/javascript; charset=utf-8"></script>',
  ].join('\r\n');
  const report = inventory({ [file]: html });
  assert.deepEqual(report.html, [{ file, role: 'example' }]);
  assert.deepEqual(report.inline, {
    scripts: 3,
    scriptLines: 3,
    events: 1,
    eventLines: 2,
  });
  assert.ok(report.hints.every((row) => row.rule === 'P.20' && row.file === file));
  assert.deepEqual(
    report.hints.map(({ detail, line, col, lines }) => [detail, line, col, lines]),
    [
      ['module-reference', 2, 1, 0],
      ['json-data', 3, 1, 0],
      ['module-inline', 4, 1, 2],
      ['event-attribute', 8, 30, 2],
      ['script-inline', 10, 1, 1],
      ['script-reference', 11, 1, 0],
      ['data-block', 12, 1, 0],
      ['vendor-block', 14, 1, 0],
      ['script-inline', 15, 1, 0],
    ],
  );
});

test('v30 P.20 keeps fixtures, inert templates and malformed HTML out of executable counts', () => {
  const fixture = 'tools/package-build/fixtures/demo/index.html';
  const file = 'apps/demo/index.html';
  const report = inventory({
    [fixture]: '<script>sample()</script>',
    [file]: '<template><script>later()</script></template><script>missing()',
    'docs/archive/sample.html': '<script>sample()</script>',
    'apps/demo/src/View.svelte': '<script>run()</script><button onclick={run}>Go</button>',
  });
  assert.deepEqual(report.html, [
    { file: fixture, role: 'fixture' },
    { file, role: 'entry' },
  ]);
  assert.deepEqual(
    report.hints.map((row) => row.detail),
    ['template-block', 'html-unresolved'],
  );
  assert.equal(report.components, 1);
});

test('v30 G.OTH.05 restricts address candidates to distributed roots and withholds their values', () => {
  const source = [
    'const a = "https://example.invalid/masked";',
    'const b = "http://www.w3.org/2000/svg";',
    'const c = "192.0.2.1";',
    'const d = "wss://" + "example.invalid";',
    'const e = `https://${host}/masked`;',
    'const f = "/local/index.html";',
    '// https://example.invalid/ignored',
    'const g = "http://www.w3.org/2000/svg/other";',
  ].join('\n');
  const file = 'packages/engine/widgets/src/entry.ts';
  const report = inventory({
    [file]: source,
    'apps/sample/tests/sample.ts': source,
    'packages/embed/examples/start.ts': source,
    'tools/demo.ts': source,
    'apps/sample/src/entry.test.ts': source,
    'packages/engine/runtime-ui/src/report-export/report-pdf-worker-source.ts': source,
    'packages/demo/fixtures/sample.ts': source,
    'apps/demo/src/View.svelte': '<script>const a = "//example.invalid/app";</script>',
  });
  assert.deepEqual(
    report.hints.map((r) => [r.file, r.line, r.detail]),
    [
      [file, 1, 'network-literal'],
      [file, 2, 'standard-namespace'],
      [file, 3, 'ip-literal'],
      [file, 4, 'network-literal'],
      [file, 8, 'network-literal'],
      ['apps/demo/src/View.svelte', 1, 'network-literal'],
    ],
  );
  assert.ok(report.hints.every((r) => r.rule === 'G.OTH.05'));
  assert.doesNotMatch(JSON.stringify(report), /masked|example\.invalid|192\.0\.2|w3\.org/);
});

test('v30 G.EDV.02 records browser navigation syntax only, including component positions', () => {
  const source = [
    'window.open(target);',
    'document.location.href = target;',
    'location.assign(target);',
    'browser?.history.back();',
    'globalThis.window.location.replace(target);',
    'history.pushState({}, "", next);',
    'if (location.href === target) return;',
    'db.open(target); record.location.replace(target);',
    'const text = "window.open(target)";',
    'window["location"] = target;',
    'window.navigation.navigate(target);',
    'globalThis.open(target);',
  ].join('\n');
  const report = inventory({
    'apps/sample/src/main.ts': source,
    'packages/ui/src/App.svelte': '<button\n onclick={() => window.open(target)}>Go</button>',
  });
  assert.deepEqual(
    report.hints.map(({ detail, line, col }) => [detail, line, col]),
    [
      ['window.open', 1, 1],
      ['location.href', 2, 1],
      ['location.assign', 3, 1],
      ['history.back', 4, 1],
      ['location.replace', 5, 1],
      ['history.pushState', 6, 1],
      ['location', 10, 1],
      ['navigation.navigate', 11, 1],
      ['window.open', 12, 1],
      ['window.open', 2, 17],
    ],
  );
  assert.ok(report.hints.every((r) => r.rule === 'G.EDV.02'));
  assert.doesNotMatch(JSON.stringify(report), /target|next/);
});

export function verifyInventoryCli(script, cwd, git) {
  const run = (...args) =>
    spawnSync(process.execPath, [script, '--inventory', '--json', ...args], {
      cwd,
      encoding: 'utf8',
    });
  mkdirSync(join(cwd, 'apps/demo/src'), { recursive: true });
  const path = 'apps/demo/index.html';
  const fixture = 'tools/package-build/fixtures/internal/read.html';
  mkdirSync(join(cwd, 'tools/package-build/fixtures/internal'), { recursive: true });
  writeFileSync(join(cwd, fixture), Buffer.from([0xc0, 0xaf]));
  writeFileSync(join(cwd, path), '<script>execute()</script>');
  writeFileSync(join(cwd, 'apps/demo/src/main.ts'), 'window.open("https://example.invalid");');
  git('add', path, fixture, 'apps/demo/src/main.ts');
  git('commit', '-m', 'inventory sample');
  writeFileSync(join(cwd, path), '<script src="entry.js"></script>');
  const head = run('--head', 'HEAD');
  const local = run();
  assert.equal(head.status, 0, head.stderr);
  assert.equal(local.status, 0, local.stderr);
  assert.deepEqual(JSON.parse(head.stdout).counts, {
    'G.EDV.02': 1,
    'G.OTH.05': 1,
    'P.20': 1,
  });
  assert.match(head.stdout, /script-inline/);
  assert.match(local.stdout, /script-reference/);
  assert.doesNotMatch(head.stdout, /example\.invalid|execute\(\)/);
  assert.equal(run('--base', 'HEAD').status, 2);
  assert.equal(run('--project', 'sample.json').status, 2);
  assert.equal(run('--head', 'missing-head-for-inventory').status, 2);
  writeFileSync(join(cwd, 'apps/demo/src/main.ts'), 'const privateName = ;');
  const broken = run();
  assert.equal(broken.status, 2);
  assert.doesNotMatch(broken.stderr, /privateName/);
}

test('v30 avoids event lookalikes, dotted keys and example source outside distributed roots', () => {
  const report = inventory({
    'apps/demo/index.html': '<p once="x" only="x" oNfOcUs="check()"></p>',
    'packages/demo/examples/src/main.ts': 'window["location.href"] = "https://example.invalid";',
    'apps/demo/src/View.svelte': '<a href="https://example.invalid">Open</a>',
    'packages/ui/src/Cell.svelte': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    'packages/demo/src/index.ts': '(window.location).assign(target);',
  });
  assert.deepEqual(
    report.hints.map((r) => [r.detail, r.col]),
    [
      ['event-attribute', 22],
      ['network-literal', 10],
      ['standard-namespace', 13],
      ['location.assign', 1],
    ],
  );
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  RULES,
  analyze,
  categoryOf,
  inScope,
  newFindings,
  parseArgs,
  scan,
} from './check-coding-standard.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('./check-coding-standard.mjs', import.meta.url));
const hard = (file, text) => analyze(file, text).filter((r) => r.level === 'hard');
const rules = (file, text) => analyze(file, text).map((r) => r.rule);
const fresh = (before, after, file = 'a.ts') =>
  newFindings(analyze(file, before), analyze(file, after));

test('每条硬规则都有反例命中、正例放行', () => {
  for (const rule of RULES.filter((r) => r.level === 'hard')) {
    assert.ok(rule.bad && rule.good, `${rule.id} 缺正反例`);
    const file = 'packages/x/src/probe.svelte.ts';
    const inSvelte = (body) =>
      rules('packages/x/src/Probe.svelte', `<script lang="ts">${body}</script>`);
    // with 在 Svelte 的严格模式脚本中本身就是解析错误（失败即关闭）。
    const hits =
      rule.id === 'no-with'
        ? rules(file, rule.bad)
        : rules(file, rule.bad).concat(inSvelte(rule.bad));
    assert.ok(hits.includes(rule.id), `${rule.id} 反例未命中`);
    if (rule.id !== 'no-with')
      assert.ok(inSvelte(rule.bad).includes(rule.id), `${rule.id} Svelte 未命中`);
    assert.ok(!rules(file, rule.good).includes(rule.id), `${rule.id} 正例被误报`);
  }
});

test('声明：保留解构、for 初始化、环境声明', () => {
  assert.deepEqual(rules('t.ts', 'declare var api: string; const { a, b } = p;'), []);
  assert.deepEqual(rules('t.ts', 'for (let i = 0, j = 1; i < j; i++) {}'), []);
  assert.deepEqual(rules('t.ts', 'var x = 1; let y = 1, z = 2;'), ['no-var', 'single-declarator']);
});

test('小数点两侧零与整数字面量', () => {
  assert.deepEqual(rules('t.ts', 'const a = [.5, 5., 1e3, 0.5, 5.0, 1_0];'), [
    'decimal-zero',
    'decimal-zero',
  ]);
});

test('== 放行 null；字符串与注释不命中', () => {
  const svelte = (s) => rules('P.svelte', `<script>${s}</script>`);
  assert.deepEqual(svelte('x == null; null != x; "a == 1"; // debugger'), []);
  assert.deepEqual(svelte('x != undefined; 0 == y;'), ['no-double-equals', 'no-double-equals']);
});

test('嵌套三元：直接父子穿透括号，回调内部不算', () => {
  assert.deepEqual(rules('t.ts', 'a ? (b ? c : d) : e ? f : g;'), [
    'no-nested-ternary',
    'no-nested-ternary',
  ]);
  assert.deepEqual(rules('t.ts', 'a ? () => (b ? c : d) : e;'), []);
  assert.deepEqual(rules('t.ts', 'a ? b : c;'), []);
});

test('debugger 仅产品代码；Biome 覆盖的文件交给 Biome，Svelte 由检查器负责', () => {
  const src = '<script>debugger;</script>';
  assert.deepEqual(rules('apps/p/src/A.svelte', src), ['no-debugger']);
  assert.deepEqual(rules('tools/scripts/probe.mjs', 'debugger;'), []);
  assert.deepEqual(rules('packages/x/src/a.test.ts', 'debugger;'), []);
  assert.deepEqual(rules('packages/x/src/a.ts', 'debugger; a == b;'), []);
});

test('with 语句与枚举初值', () => {
  assert.deepEqual(rules('t.js', 'with (x) {}'), ['no-with']);
  assert.deepEqual(rules('t.ts', 'enum E { A = 0, B, C = "c" }'), ['enum-initializer']);
  assert.deepEqual(rules('t.js', 'const enumLike = { A: 1 };'), []);
});

test('Svelte：module 与 instance 脚本、行号偏移、模板不扫描、非 ts 脚本不查枚举', () => {
  const text =
    '<script module lang="ts">\nconst x = .5;</script>\n<script lang="ts">\nvar y = 1;</script>\n{a ? b ? c : d : e}';
  assert.deepEqual(
    analyze('S.svelte', text).map((r) => [r.rule, r.line]),
    [
      ['decimal-zero', 2],
      ['no-var', 4],
    ],
  );
  assert.deepEqual(rules('S.svelte', '<script>const f = () => false;</script>'), []);
});

test('范围与类别：产品 TS、Svelte、工程脚本、测试都在范围内', () => {
  for (const f of [
    'packages/page/src/a.ts',
    'apps/platform/src/A.svelte',
    'tools/scripts/x.mjs',
    'tests/a.test.ts',
    'vitest.config.ts',
  ])
    assert.ok(inScope(f), f);
  for (const f of [
    'node_modules/a/b.js',
    'pages/a.ts',
    'tools/fixtures/a.ts',
    'metriccanvas-authoring/core/a.ts',
    'packages/a/src/x.d.ts',
    'docs/a.ts',
    'README.md',
  ])
    assert.ok(!inScope(f), f);
  assert.equal(categoryOf('apps/p/src/a.test.ts'), 'test');
  assert.equal(categoryOf('tests/x.ts'), 'test');
  assert.equal(categoryOf('packages/p/src/a.ts'), 'product');
  assert.equal(categoryOf('tools/scripts/a.mjs'), 'script');
});

test('提示级只作为 hint 返回，不是硬命中', () => {
  const text = 'export function f(a, b, c, d, e, g): void {}\nexport function h() { return x!; }';
  const rows = analyze('t.ts', text);
  assert.deepEqual(rows.map((r) => [r.rule, r.level]).sort(), [
    ['exported-return-type', 'hint'],
    ['max-params', 'hint'],
    ['non-null-assertion', 'hint'],
  ]);
  assert.deepEqual(hard('t.ts', text), []);
  assert.deepEqual(rules('t.ts', 'a();\n'.repeat(2000)), []);
  assert.deepEqual(rules('t.ts', 'a();\n'.repeat(2001)), ['max-file-lines']);
});

test('增量：偏移、重排、格式与注释变化不算新增', () => {
  const before = 'var a = 1;\nvar b = 2;';
  assert.equal(fresh(before, '\n\n// note\nvar b = 2;\nvar a = 1;').length, 0);
  assert.equal(fresh(before, 'var   a=1 ;/* c */\nvar b\n=\n2;').length, 0);
});

test('增量：同数量替换、复制重复、新增算新增，修复不算', () => {
  assert.equal(fresh('var a = 1;', 'var a = 2;').length, 1);
  assert.equal(fresh('var a = 1;', 'var a = 1;\nvar a = 1;').length, 1);
  assert.equal(fresh('var a = 1;', 'var a = 1;\nvar b = 1;').length, 1);
  assert.equal(fresh('var a = 1;', 'const a = 1;').length, 0);
  assert.equal(fresh('a ? b ? c : d : e;', 'a ? b ? c : d : e;\nx ? y ? z : w : v;').length, 1);
});

test('增量：文件改名或移动可抵消，原文件仍在则复制算新增', () => {
  const before = analyze('old.ts', 'var a = 1;');
  assert.equal(newFindings(before, analyze('new.ts', 'var a = 1;')).length, 0);
  assert.equal(newFindings(before, analyze('new.ts', 'var a = 2;')).length, 1);
  const both = [...before, ...analyze('keep.ts', 'let z = 0;')];
  assert.equal(newFindings(both, [...before, ...analyze('copy.ts', 'var a = 1;')]).length, 1);
});

test('格式化幂等：Biome 格式化前后增量结果不变', () => {
  const messy = 'var   a=1,b=2 ;\nconst   r=x==y? (  p?q:s ) :.5 ;\nenum E{A,B}\n';
  const formatted = spawnSync('node_modules/.bin/biome', ['format', '--stdin-file-path=probe.ts'], {
    cwd: ROOT,
    input: messy,
    encoding: 'utf8',
  });
  assert.equal(formatted.status, 0, formatted.stderr);
  assert.notEqual(formatted.stdout, messy);
  assert.equal(fresh(messy, formatted.stdout).length, 0);
  // 格式化器会把 .5 补成 0.5：只允许减少命中，格式化后的文本再回放也不得新增。
  assert.ok(analyze('probe.ts', formatted.stdout).length < analyze('probe.ts', messy).length);
});

test('解析失败即抛错', () => {
  assert.throws(() => analyze('t.ts', 'const = ;'));
  assert.throws(() => analyze('S.svelte', '<script lang="ts">'));
});

test('命令行：无效基线与无效参数返回 2，同提交返回 0', () => {
  const run = (...args) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(run('--base', 'bad-ref-xyz-2393').status, 2);
  assert.equal(run('--base', 'HEAD', '--head', 'bad-ref-xyz-2393').status, 2);
  assert.equal(run('--bogus').status, 2);
  assert.equal(run('--base', 'HEAD', '--head', 'HEAD').status, 0);
  assert.throws(() => parseArgs(['--merge-base']));
});

test('检查器自身与其测试用同版本规则复验为零硬命中', () => {
  for (const f of [
    'tools/scripts/check-coding-standard.mjs',
    'tools/scripts/check-coding-standard.test.mjs',
  ]) {
    assert.deepEqual(hard(f, readFileSync(`${ROOT}${f}`, 'utf8')), [], f);
  }
  assert.equal(scan(new Map([['a.ts', 'const a = 1;']])).length, 0);
});

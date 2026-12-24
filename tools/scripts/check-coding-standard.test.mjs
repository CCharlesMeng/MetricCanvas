import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  analyze,
  categoryOf,
  inScope,
  newFindings,
  parseArgs,
  RULES,
  RULESET_VERSION,
  scan,
} from './check-coding-standard.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('./check-coding-standard.mjs', import.meta.url));
const rules = (file, text) => analyze(file, text).map((r) => r.rule);
const fresh = (before, after, file = 'a.tsx') =>
  newFindings(analyze(file, before), analyze(file, after));

test('每条硬规则都有反例命中、正例放行（覆盖 Svelte 与未纳入 Biome 的 TS/JS）', () => {
  assert.equal(RULES.length, 13);
  for (const rule of RULES) {
    assert.equal(rule.level, 'hard');
    assert.ok(rule.bad && rule.good, `${rule.id} 缺正反例`);
    const uncoveredFile = 'metriccanvas-authoring/core/probe.ts';
    const inSvelte = (body) =>
      rules('packages/x/src/Probe.svelte', `<script lang="ts">${body}</script>`);
    // with 在 Svelte 的严格模式脚本中本身就是解析错误（失败即关闭）。
    assert.ok(rules(uncoveredFile, rule.bad).includes(rule.id), `${rule.id} 反例未命中`);
    if (rule.id !== 'no-with') {
      assert.ok(inSvelte(rule.bad).includes(rule.id), `${rule.id} Svelte 未命中`);
    }
    assert.ok(!rules(uncoveredFile, rule.good).includes(rule.id), `${rule.id} 正例被误报`);
  }
});

test('Biome 与 R10 分工：8 条原生规则在普通 JS/TS 由 Biome 接管，5 条缺口与 TS 包装由 R10 补齐', (t) => {
  const covered = 'packages/x/src/a.ts';
  // Biome 接管的 7 条纯 owner:'biome' 规则不在普通 TS 重复报告
  assert.deepEqual(
    rules(
      covered,
      'var a = 1; const x = 1, y = 2; if (a == 1) {} const z = a ? (x ? 1 : 2) : 3; debugger; enum E { A }',
    ),
    [],
  );
  // 5 条 Biome 缺口规则在普通 TS 全量拦截
  assert.deepEqual(
    rules(
      covered,
      "const r = .5; let a = b = 1; new Date; const s = 'a\\\nb'; enum E { A = source.id }",
    ),
    ['decimal-zero', 'no-chained-assignment', 'new-parentheses', 'no-string-continuation', 'enum-literal'],
  );
  // no-prototype-builtins 与 single-declarator: 普通写法交 Biome，TS 断言包装与 export 多声明由 R10 补齐
  assert.deepEqual(rules(covered, 'obj.hasOwnProperty(key); obj["isPrototypeOf"](key);'), []);
  assert.deepEqual(
    rules(
      covered,
      '(obj.hasOwnProperty as Fn)(key); obj["isPrototypeOf" as const](key); export const p = 1, q = 2;',
    ),
    ['no-prototype-builtins', 'no-prototype-builtins', 'single-declarator'],
  );
  // 用仓内真实 biome.json 复验 Biome 确实会拦下全部 8 条规则
  const dir = mkdtempSync(join(tmpdir(), 'biome-parity-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sample = join(dir, 'sample.ts');
  writeFileSync(
    sample,
    [
      'var a = 1;',
      'const x = 1, y = 2;',
      'export const eq = a == x;',
      'export const tern = eq ? (x ? 1 : 2) : 3;',
      'export enum E { A }',
      'export const has = ({}).hasOwnProperty("a");',
      'debugger;',
      'export { y };',
    ].join('\n'),
  );
  const res = spawnSync(join(ROOT, 'node_modules/.bin/biome'), ['lint', '--config-path', ROOT, sample], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(res.status, 1);
  for (const ruleName of [
    'lint/suspicious/noVar',
    'lint/style/useSingleVarDeclarator',
    'lint/suspicious/noDoubleEquals',
    'lint/style/noNestedTernary',
    'lint/style/useEnumInitializers',
    'lint/suspicious/noPrototypeBuiltins',
    'lint/suspicious/noDebugger',
  ]) {
    assert.ok(res.stdout.includes(ruleName) || res.stderr.includes(ruleName), `Biome 未命中 ${ruleName}`);
  }
});

test('声明、比较、三元、构造、字符串续行与枚举边界', () => {
  const f = 'P.tsx';
  assert.deepEqual(rules(f, 'declare var api: string; const { a, b } = p;'), []);
  assert.deepEqual(rules(f, 'for (let i = 0, j = 1; i < j; i++) {}'), []);
  assert.deepEqual(rules(f, 'var x = 1; let y = 1, z = 2;'), ['no-var', 'single-declarator']);
  assert.deepEqual(rules(f, 'const a = [.5, 5., 1e3, 0.5, 5.0, 1_0];'), ['decimal-zero', 'decimal-zero']);
  assert.deepEqual(rules(f, 'x == null; null != x; "a == 1"; // debugger'), []);
  assert.deepEqual(rules(f, 'x != undefined; 0 == y;'), ['no-double-equals', 'no-double-equals']);
  assert.deepEqual(rules(f, 'a ? (b ? c : d) : e ? f : g;'), ['no-nested-ternary', 'no-nested-ternary']);
  assert.deepEqual(rules(f, 'a ? () => (b ? c : d) : e; a ? b : c;'), []);
  assert.deepEqual(rules('t.jsx', 'with (x) {}'), ['no-with']);
  assert.deepEqual(rules(f, 'a = (b = 1); let c = d = e = 1; a += (b ||= 1);'), [
    'no-chained-assignment',
    'no-chained-assignment',
    'no-chained-assignment',
  ]);
  assert.deepEqual(rules(f, 'a = 1; b = a; [a = 1, b = 2] = values; const { value = 1 } = s;'), []);
  assert.deepEqual(rules(f, "const a = 'a\\nb'; const b = `a\nb`; new Date();"), []);
  assert.deepEqual(rules(f, 'enum M { OK = -1, BIT = 1 << 2, BAD = other.value, B }'), [
    'enum-literal',
    'enum-initializer',
  ]);
});

test('Svelte：module/instance 脚本、模板表达式、BOM 与非产品组件 debugger 边界', () => {
  const text = [
    '\uFEFF<script module lang="ts">const m = .5;</script>',
    '<script lang="ts">var x = 0;</script>',
    '{#if x == 1}',
    '  <button title="值 {.5}" onclick={() => {',
    '    debugger;',
    '  }}>{item.hasOwnProperty(key)}</button>',
    '{/if}',
  ].join('\r\n');
  assert.deepEqual(
    analyze('apps/p/src/P.svelte', text).map((r) => [r.rule, r.line, r.col]),
    [
      ['decimal-zero', 1, 37],
      ['no-var', 2, 19],
      ['no-double-equals', 3, 6],
      ['decimal-zero', 4, 21],
      ['no-debugger', 5, 5],
      ['no-prototype-builtins', 6, 7],
    ],
  );
  assert.ok(!rules('tests/P.svelte', text).includes('no-debugger'));
  assert.deepEqual(
    rules('P.svelte', '{#if ok}{ @const { x = .5 } = get(.2) }{/if}'),
    ['decimal-zero', 'decimal-zero'],
  );
  assert.deepEqual(
    rules(
      'P.svelte',
      [
        '<!-- {x == 1} -->',
        '<svelte:element this="my-tag" title="x == .5">x == .5</svelte:element>',
        '{#if x == null}{ready ? () => (x ? a : b) : other}{/if}',
        '<style>p { opacity: .5; }</style>',
      ].join('\n'),
    ),
    [],
  );
  assert.throws(() => analyze('P.svelte', '{#if x == }{/if}'), /P\.svelte:1:11/);
});

test('范围与类别：产品 TS、Svelte、创作源码、工程脚本与排除目录', () => {
  for (const f of [
    'packages/page/src/a.ts',
    'apps/platform/src/A.svelte',
    'metriccanvas-authoring/core/a.ts',
    'metriccanvas-authoring/contracts/authored/a.ts',
    'tools/scripts/x.mjs',
    'tests/a.test.ts',
    'vitest.config.ts',
  ]) {
    assert.ok(inScope(f), f);
  }
  for (const f of [
    'node_modules/a/b.js',
    'pages/a.ts',
    'tools/fixtures/a.ts',
    'metriccanvas-authoring/contracts/generated/a.ts',
    'packages/a/src/x.d.ts',
    'docs/a.ts',
    'README.md',
  ]) {
    assert.ok(!inScope(f), f);
  }
  assert.equal(categoryOf('apps/p/src/a.test.ts'), 'test');
  assert.equal(categoryOf('tests/x.ts'), 'test');
  assert.equal(categoryOf('packages/p/src/a.ts'), 'product');
  assert.equal(categoryOf('metriccanvas-authoring/core/a.ts'), 'product');
  assert.equal(categoryOf('tools/scripts/a.mjs'), 'script');
});

test('增量对比：偏移/重排/格式/注释/唯一迁移抵扣；替换/复制/歧义迁移计新增', () => {
  const before = 'var a = 1;\nvar b = 2;';
  assert.equal(fresh(before, '\n\n// note\nvar b = 2;\nvar a = 1;').length, 0);
  assert.equal(fresh(before, 'var   a=1 ;/* c */\nvar b\n=\n2;').length, 0);
  assert.equal(fresh('var a = 1;', 'var a = 2;').length, 1);
  assert.equal(fresh('var a = 1;', 'var a = 1;\nvar a = 1;').length, 1);
  assert.equal(fresh('var a = 1;', 'const a = 1;').length, 0);
  assert.equal(fresh('const a = .5;', 'const a = .50;', 'a.ts').length, 1);

  const compareFiles = (b, h) => {
    const base = new Map(Object.entries(b));
    const head = new Map(Object.entries(h));
    return newFindings(scan(base), scan(head), { base, head }).map((row) => row.file);
  };
  const bad = 'const x = .5;';
  const clean = 'const x = 0.5;';
  assert.deepEqual(compareFiles({ 'a.ts': bad }, { 'c.ts': bad }), []);
  assert.deepEqual(compareFiles({ 'a.ts': bad }, { 'c.ts': bad, 'd.ts': bad }), ['c.ts', 'd.ts']);
  assert.deepEqual(compareFiles({ 'a.ts': bad, 'b.ts': clean }, { 'a.ts': clean, 'b.ts': bad }), ['b.ts']);
});

test('格式化幂等与解析失败即关闭', () => {
  const messy = 'const   r = .5 ; const   d = new   Date ; enum E { A = source.id }\n';
  const formatted = spawnSync('node_modules/.bin/biome', ['format', '--stdin-file-path=probe.ts'], {
    cwd: ROOT,
    input: messy,
    encoding: 'utf8',
  });
  assert.equal(formatted.status, 0, formatted.stderr);
  assert.equal(fresh(messy, formatted.stdout, 'probe.ts').length, 0);
  assert.ok(analyze('probe.ts', formatted.stdout).length < analyze('probe.ts', messy).length);
  assert.throws(() => analyze('t.ts', 'const = ;'));
  assert.throws(() => analyze('S.svelte', '<script lang="ts">'));
});

test('命令行：参数校验、--full、--base、未暂存改名与非法 UTF-8 失败即关闭', (t) => {
  const runRoot = (...args) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(runRoot('--base', 'bad-ref-xyz-2393').status, 2);
  assert.equal(runRoot('--base', 'HEAD', '--head', 'bad-ref-xyz-2393').status, 2);
  assert.equal(runRoot('--bogus').status, 2);
  assert.equal(runRoot('--base', 'HEAD', '--head', 'HEAD').status, 0);
  assert.throws(() => parseArgs(['--merge-base']));
  assert.throws(() => parseArgs(['--full', '--base', 'HEAD']));

  const cwd = mkdtempSync(join(ROOT, 'node_modules', 'r10-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const script = join(cwd, 'tools/scripts/check-coding-standard.mjs');
  const run = (...args) =>
    spawnSync(process.execPath, [script, '--base', 'HEAD', '--json', ...args], {
      cwd: ROOT,
      encoding: 'utf8',
    });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('commit', '--allow-empty', '-m', 'empty');
  mkdirSync(join(cwd, 'tools/scripts'), { recursive: true });
  copyFileSync(SCRIPT, script);

  const a = join(cwd, 'a.ts');
  const b = join(cwd, 'b.ts');
  const c = join(cwd, 'c.ts');
  writeFileSync(a, 'const n = .5;');
  writeFileSync(b, 'const n = 0.5;');
  assert.equal(run().status, 2);
  git('add', 'a.ts', 'b.ts', 'tools/scripts/check-coding-standard.mjs');
  git('commit', '-m', 'base');

  const fullBad = spawnSync(process.execPath, [script, '--full', '--head', 'HEAD'], { encoding: 'utf8' });
  assert.equal(fullBad.status, 1);
  assert.match(fullBad.stderr, /a\.ts:1:/);

  renameSync(a, c);
  assert.equal(run().status, 0);
  git('add', 'a.ts', 'c.ts');
  git('commit', '-m', 'move');
  assert.equal(run('--base', 'HEAD^', '--head', 'HEAD').status, 0);

  writeFileSync(c, 'const n = 0.5;');
  writeFileSync(b, 'const n = .5;');
  const added = run();
  assert.equal(added.status, 1);
  const parsed = JSON.parse(added.stdout);
  assert.equal(parsed.ruleset, RULESET_VERSION);
  assert.deepEqual(parsed.hard.map((row) => row.file), ['b.ts']);

  writeFileSync(b, 'const n = 0.5;');
  const invalid = join(cwd, '中文.ts');
  writeFileSync(invalid, Buffer.from([47, 47, 32, 0xc0, 0xaf]));
  const utf8Fail = run();
  assert.equal(utf8Fail.status, 2);
  assert.match(utf8Fail.stderr, /中文\.ts.*UTF-8/);
});

test('检查器自身与其测试用同版本规则复验为零硬命中', () => {
  for (const f of [
    'tools/scripts/check-coding-standard.mjs',
    'tools/scripts/check-coding-standard.test.mjs',
  ]) {
    assert.deepEqual(analyze(f, readFileSync(`${ROOT}${f}`, 'utf8')), [], f);
  }
  assert.equal(scan(new Map([['a.ts', 'const a = 1;']])).length, 0);
});

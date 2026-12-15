import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
import { registerEffectCases } from './coding-standard/effect-cases.mjs';
import { reviewProject } from './coding-standard/project.mjs';
import { registerLifecycleCases } from './coding-standard/project-cases.mjs';
import { verifyModuleCli } from './coding-standard/module-cases.mjs';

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
  assert.deepEqual(rules('t.js', 'a ? () => (b ? c : d) : e;'), []);
  assert.deepEqual(rules('t.ts', 'a ? (): string => (b ? c : d) : e;'), []);
  assert.deepEqual(rules('t.ts', 'a ? () => (b ? c : d) : e;'), ['implementation-return-type']);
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

test('Svelte：module 与 instance 脚本及模板共用原文件行号', () => {
  const text =
    '<script module lang="ts">\nconst x = .5;</script>\n<script lang="ts">\nvar y = 1;</script>\n{a ? b ? c : d : e}';
  assert.deepEqual(
    analyze('S.svelte', text).map((r) => [r.rule, r.line]),
    [
      ['decimal-zero', 2],
      ['no-var', 4],
      ['no-nested-ternary', 5],
    ],
  );
  assert.deepEqual(rules('S.svelte', '<script>const f = () => false;</script>'), []);
});

test('Svelte：条件、属性与多行回调保留原文件行列和脚本的产品范围', () => {
  const text = [
    '\uFEFF<script lang="ts">var x = 0;</script>',
    '{#if x == 1}',
    '  <button title="值 {.5}" onclick={(e: MouseEvent) => {',
    '    debugger;',
    '    pick(e.target!);',
    '  }}>{item.hasOwnProperty(key)}</button>',
    '{/if}',
  ].join('\r\n');
  assert.deepEqual(
    analyze('apps/p/src/P.svelte', text).map((r) => [r.rule, r.line, r.col]),
    [
      ['no-var', 1, 20],
      ['no-double-equals', 2, 6],
      ['decimal-zero', 3, 21],
      ['implementation-return-type', 3, 35],
      ['no-debugger', 4, 5],
      ['non-null-assertion', 5, 10],
      ['no-prototype-builtins', 6, 7],
    ],
  );
  assert.ok(!rules('tests/P.svelte', text).includes('no-debugger'));
});

test('Svelte：循环、解构、键、指令、展开和声明的嵌套表达式各计一次', () => {
  const text = [
    '{#each rows.filter(x => x != "") as { count = .1 } (count == key)}',
    '  {@const view = ok ? a : (b ? c : d)}',
    '  <div class:active={count == 2} {...{ opacity: .4 }}>{@html fmt(.8)}</div>',
    '{/each}',
  ].join('\n');
  assert.deepEqual(rules('P.svelte', text), [
    'no-double-equals',
    'decimal-zero',
    'no-double-equals',
    'no-nested-ternary',
    'no-double-equals',
    'decimal-zero',
    'decimal-zero',
  ]);
});

test('Svelte：@const 前允许空白，解构默认值与初始化表达式分别定位', () => {
  const text = '{#if ok}{ @const { x = .5 } = get(.2) }{/if}';
  assert.deepEqual(
    analyze('P.svelte', text).map((r) => [r.rule, r.col]),
    [
      ['decimal-zero', text.indexOf('.5') + 1],
      ['decimal-zero', text.indexOf('.2') + 1],
    ],
  );
});

test('Svelte：模板可独立出现，模块 TS 同样启用模板类型提示', () => {
  assert.deepEqual(rules('P.svelte', '<script module lang="ts"></script>{(value as Row)!.id}'), [
    'non-null-assertion',
  ]);
  const text =
    '{#snippet view(x = .2)}<svelte:element this={x == 1 ? a : b} />{/snippet}{@render view(.5)}';
  assert.deepEqual(rules('P.svelte', text), ['decimal-zero', 'no-double-equals', 'decimal-zero']);
});

test('Svelte：解构和类型注解中的静态属性名允许保留字，计算属性仍需检查', () => {
  const text = [
    '<script lang="ts"></script>',
    '{#snippet view(row: { default: string })}{row.default}{/snippet}',
    '{#each rows as { new: name, [a == b]: count }}{name}{count}{/each}',
  ].join('\n');
  assert.deepEqual(rules('P.svelte', text), ['no-double-equals']);
});

test('Svelte：静态标记、样式、注释、空值判断和回调内部独立三元不误报', () => {
  const text = [
    '<!-- {x == 1} -->',
    '<svelte:element this="my-tag" title="x == .5">x == .5</svelte:element>',
    '{#if x == null}{ready ? () => (x ? a : b) : other}{/if}',
    '<style>p { opacity: .5; }</style>',
  ].join('\n');
  assert.deepEqual(rules('P.svelte', text), []);
  assert.throws(() => analyze('P.svelte', '{#if x == }{/if}'), /P\.svelte:1:11/);
});

test('Svelte：模板表达式沿用脚本指纹，格式变化抵消，复制与替换产生增量', () => {
  const base = '{row == "x"}';
  assert.deepEqual(fresh(base, "\n<div title={row /* note */ == 'x'}></div>", 'P.svelte'), []);
  assert.equal(fresh(base, base + base, 'P.svelte').length, 1);
  assert.equal(fresh(base, '{row == "y"}', 'P.svelte').length, 1);
  assert.deepEqual(fresh(base, '{row === "x"}', 'P.svelte'), []);
  assert.deepEqual(fresh('<script>row == "x";</script>', base, 'P.svelte'), []);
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
    'metriccanvas-authoring/contracts/generated/a.ts',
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
  assert.equal(
    newFindings(before, analyze('new.ts', 'var a = 1;'), {
      base: new Map([['old.ts', 'var a = 1;']]),
      head: new Map([['new.ts', 'var a = 1;']]),
    }).length,
    0,
  );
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
    'tools/scripts/coding-standard/syntax.mjs',
    'tools/scripts/coding-standard/layout.mjs',
    'tools/scripts/coding-standard/project.mjs',
    'tools/scripts/coding-standard/conventions.mjs',
    'tools/scripts/coding-standard/project-modules.mjs',
    'tools/scripts/coding-standard/expressions.mjs',
    'tools/scripts/coding-standard/project-scope.mjs',
    'tools/scripts/coding-standard/errors.mjs',
    'tools/scripts/coding-standard/globals.mjs',
    'tools/scripts/coding-standard/collections.mjs',
    'tools/scripts/coding-standard/bindings.mjs',
    'tools/scripts/coding-standard/lifecycle.mjs',
    'tools/scripts/coding-standard/project-cases.mjs',
    'tools/scripts/coding-standard/module-cases.mjs',
    'tools/scripts/coding-standard/effect-cases.mjs',
    'tools/scripts/coding-standard/effects.mjs',
    'tools/scripts/coding-standard/module-review.mjs',
  ]) {
    assert.deepEqual(hard(f, readFileSync(`${ROOT}${f}`, 'utf8')), [], f);
  }
  assert.equal(scan(new Map([['a.ts', 'const a = 1;']])).length, 0);
});

function compareFiles(before, after) {
  const base = new Map(Object.entries(before));
  const head = new Map(Object.entries(after));
  return newFindings(scan(base), scan(head), { base, head }).map((row) => row.file);
}

test('清洁文件仍存在，不能用 A 的修复抵扣 B 的新增', () => {
  const bad = 'var a = 1;';
  const clean = 'let a = 1;';
  const base = { 'a.ts': bad, 'b.ts': clean };
  assert.deepEqual(compareFiles(base, { 'a.ts': clean, 'b.ts': bad }), ['b.ts']);
  assert.deepEqual(compareFiles(base, { 'b.ts': bad }), ['b.ts']);
  assert.deepEqual(compareFiles(base, { 'a.ts': clean, 'c.ts': bad }), ['c.ts']);
  assert.deepEqual(compareFiles(base, { 'c.ts': bad, 'b.ts': bad }), ['b.ts']);
});

test('只继承唯一的完整迁移，歧义、无关删除和无清单调用均不得抵扣', () => {
  const bad = 'var a = 1;';
  const base = { 'a.ts': bad };
  assert.deepEqual(compareFiles(base, { 'c.ts': bad }), []);
  assert.deepEqual(compareFiles(base, { 'c.ts': bad, 'd.ts': bad }), ['c.ts', 'd.ts']);
  assert.deepEqual(compareFiles({ ...base, 'b.ts': bad }, { 'c.ts': bad }), ['c.ts']);
  assert.deepEqual(compareFiles(base, { 'c.ts': bad + ' run();' }), ['c.ts']);
  assert.deepEqual(compareFiles({ ...base, 'b.ts': bad }, { 'b.ts': bad + bad }), ['b.ts']);
  assert.equal(newFindings(analyze('a.ts', bad), analyze('c.ts', bad)).length, 1);
});

test('保留未扫描路径和小数字面量原始写法', () => {
  const base = new Map([['old.ts', 'var a = 1;']]);
  const head = new Map([['new.ts', 'var a = 1;']]);
  for (const paths of [
    { headPaths: new Set(['old.ts', 'new.ts']) },
    { basePaths: new Set(['old.ts', 'new.ts']) },
  ]) {
    assert.equal(newFindings(scan(base), scan(head), { base, head, ...paths }).length, 1);
  }
  assert.equal(fresh('const a = .5;', 'const a = .50;').length, 1);
});

function verifyReviewCli(run, cwd, b) {
  writeFileSync(b, 'if (ready) run();');
  const notes = join(cwd, 'notes');
  mkdirSync(notes);
  for (let i = 0; i < 51; i++) {
    writeFileSync(join(notes, String(i) + '.md'), '');
  }
  const reviewOnly = run();
  assert.equal(reviewOnly.status, 0, reviewOnly.stderr);
  const preview = JSON.parse(reviewOnly.stdout);
  assert.equal(preview.ruleset, RULESET_VERSION);
  assert.deepEqual(
    preview.hints.map((row) => [row.rule, row.file, row.col]),
    [
      ['directory-size', 'notes/', 1],
      ['control-braces', 'b.ts', 12],
    ],
  );
  writeFileSync(b, 'if (ready) { run(); }');
  rmSync(join(notes, '50.md'));
  assert.deepEqual(JSON.parse(run().stdout).hints, []);
  writeFileSync(b, 'class wrong_name {}');
  const named = run();
  assert.equal(named.status, 0, named.stderr);
  assert.deepEqual(
    JSON.parse(named.stdout).hints.map((r) => [r.rule, r.file, r.line, r.col]),
    [['class-name', 'b.ts', 1, 7]],
  );
  writeFileSync(b, 'class CorrectName {}');
  assert.deepEqual(JSON.parse(run().stdout).hints, []);
}

test('CLI 在脚本所属的 Git 工作树核对未暂存改名与已提交文件，拒绝空基线', (t) => {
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
  mkdirSync(join(cwd, 'tools/scripts/coding-standard'), { recursive: true });
  copyFileSync(SCRIPT, script);
  const modules = [
    'syntax',
    'layout',
    'project',
    'conventions',
    'module-review',
    'project-modules',
    'expressions',
    'project-scope',
    'errors',
    'globals',
    'effects',
    'collections',
    'bindings',
    'lifecycle',
  ].map((name) => `tools/scripts/coding-standard/${name}.mjs`);
  for (const path of modules) {
    copyFileSync(join(ROOT, path), join(cwd, path));
  }
  const a = join(cwd, 'a.ts');
  const b = join(cwd, 'b.ts');
  const c = join(cwd, 'c.ts');
  writeFileSync(a, 'var a = 1;');
  writeFileSync(b, 'let a = 1;');
  assert.equal(run().status, 2);
  git('add', 'a.ts', 'b.ts', ...modules, 'tools/scripts/check-coding-standard.mjs');
  git('commit', '-m', 'base');
  renameSync(a, c);
  assert.equal(run().status, 0);
  git('add', 'a.ts', 'c.ts');
  git('commit', '-m', 'move');
  assert.equal(run('--base', 'HEAD^', '--head', 'HEAD').status, 0);
  writeFileSync(c, 'let a = 1;');
  writeFileSync(b, 'var a = 1;');
  const result = run();
  assert.equal(result.status, 1);
  assert.deepEqual(
    JSON.parse(result.stdout).hard.map((row) => row.file),
    ['b.ts'],
  );
  verifyReviewCli(run, cwd, b);
  verifyModuleCli(run, cwd);
  const path = '中文.ts';
  const invalid = join(cwd, path);
  writeFileSync(invalid, '\uFEFF// 保留 BOM 和合法的替代字符 \uFFFD');
  writeFileSync(b, 'let a = 1;');
  assert.equal(run().status, 0);
  writeFileSync(invalid, Buffer.from([47, 47, 32, 0xc0, 0xaf]));
  const local = run();
  assert.equal(local.status, 2);
  assert.match(local.stderr, /中文\.ts.*UTF-8/);
  git('add', path);
  git('commit', '-m', 'invalid bytes in a comment');
  const committed = run('--base', 'HEAD^', '--head', 'HEAD');
  assert.equal(committed.status, 2);
  assert.match(committed.stderr, /中文\.ts.*UTF-8/);
});

test('JSX 和 TSX 用各自的类型及比较规则定位表达式', () => {
  const text = 'const Panel = () => <div>{x == y}</div>;';
  for (const file of ['x.jsx', 'x.tsx']) assert.ok(inScope(file));
  assert.equal(categoryOf('packages/example/x.test.tsx'), 'test');
  assert.deepEqual(rules('x.jsx', text), ['no-double-equals']);
  assert.deepEqual(rules('x.tsx', text), ['implementation-return-type', 'no-double-equals']);
});

test('对象键边界：组件脚本检查直接原型调用，for-in 提示检视，安全借用放行', () => {
  for (const method of ['hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable']) {
    for (const call of [`obj.${method}(key)`, `obj['${method}'](key)`]) {
      assert.deepEqual(rules('P.svelte', `<script>${call}</script>`), ['no-prototype-builtins']);
    }
    assert.deepEqual(
      rules('P.svelte', `<script>Object.prototype.${method}.call(obj,key)</script>`),
      [],
    );
  }
  assert.deepEqual(rules('t.ts', 'for (const k in obj) use(obj[k]);'), ['review-for-in']);
  assert.deepEqual(rules('t.ts', 'for (const k of Object.keys(obj)) use(obj[k]);'), []);
  assert.deepEqual(rules('P.svelte', '<script>Object.hasOwn(obj, key)</script>'), []);
});

test('连续赋值与解构默认值、相邻赋值有明确边界', () => {
  for (const text of ['a = (b = 1);', 'let a = b = c = 1;', 'a += (b ||= 1);']) {
    assert.deepEqual(
      hard('test.ts', text).map((r) => r.rule),
      ['no-chained-assignment'],
    );
  }
  assert.deepEqual(hard('test.ts', 'a = 1; b = a; [a = 1, b = 2] = values;'), []);
  assert.deepEqual(hard('test.ts', 'const { value = 1 } = source; const ok = a === b;'), []);
});

test('原始字符串续行、无括号构造与枚举初值保留源码定位', () => {
  const text = "const title = 'a\\\r\nb';\nconst rows = new Map;";
  assert.deepEqual(
    hard('test.ts', text).map((r) => [r.rule, r.line, r.col]),
    [
      ['no-string-continuation', 1, 15],
      ['new-parentheses', 3, 14],
    ],
  );
  assert.deepEqual(hard('test.ts', "const a = 'a\\nb'; const b = `a\nb`; new Date();"), []);
  assert.deepEqual(rules('m.ts', 'enum M { OK = -1, OPEN_TAB = "a", next = other.value }').sort(), [
    'enum-literal',
    'enum-name',
  ]);
  assert.deepEqual(rules('m.ts', 'enum M { A = 1 << 2 }'), ['review-enum-bits']);
  assert.deepEqual(rules('m.ts', 'enum M { A = value | 1 }'), ['enum-literal']);
});

test('属性换行与分行调用按同一个对象或链计算，分开独立回调', () => {
  const check = (text) => rules('m.js', text);
  assert.deepEqual(check('const value = {a,b,c,d};'), []);
  assert.deepEqual(check('const value = {a,b,c,d,...extra};'), ['object-property-lines']);
  assert.deepEqual(check('const value = {\n a,\n b,\n c,\n d, ...extra\n};'), [
    'object-property-lines',
  ]);
  assert.deepEqual(check('const value = {\n a,\n b,\n c,\n d,\n /* keep */ ...extra\n};'), []);
  assert.deepEqual(check('factory().a().b().c().d();'), []);
  assert.deepEqual(check('obj.a().b().c().d().e().f();'), ['method-chain-line']);
  assert.deepEqual(check('obj.a().b().c().d()\n .e(); obj.f().g();'), []);
  assert.deepEqual(check('a.b().c(() => x.a().b().c()).d().e();'), []);
  assert.deepEqual(check('a?.b().c().d().e()["f"]();'), ['method-chain-line']);
});

test('函数层级按独立实现计算，回调与块各自计数', () => {
  const blocks = 'if(a){if(b){if(c){if(d){';
  assert.deepEqual(rules('m.js', blocks + 'if (e) work();}}}}'), ['block-depth']);
  assert.deepEqual(rules('m.js', blocks + 'function f(){if(e) work();}}}}}'), []);
  assert.deepEqual(
    rules('m.js', 'if(a) x(); else if(b) x(); else if(c) x(); else if(d) x(); else if(e) x();'),
    [],
  );
  const callbacks = 'run(() => '.repeat(4);
  assert.deepEqual(rules('m.js', callbacks + 'go()' + ')'.repeat(4)), []);
  assert.deepEqual(rules('m.js', callbacks + 'run(function(){})' + ')'.repeat(4)), [
    'callback-depth',
  ]);
  assert.deepEqual(rules('m.js', 'a(()=>1); b(()=>2); c(()=>3); d(()=>4); e(()=>5);'), []);
});

test('TS 内部函数、方法、箭头及回调也须检视返回类型，排除无实现签名、构造器和 setter', () => {
  const text = [
    'function local() {}',
    'class Item { constructor() {} set name(v: string) {} get name(){return "s"} work(){} }',
    'const f = function() {}; const g = () => 3; fns.map(x => x);',
    'declare function external(): void; export function api() {}',
  ].join('\n');
  const hits = analyze('m.ts', text);
  assert.deepEqual(
    hits.map((r) => r.rule),
    [...Array(6).fill('implementation-return-type'), 'exported-return-type'],
  );
  assert.deepEqual(rules('m.js', 'const g = () => 3;'), []);
  assert.deepEqual(
    rules('m.ts', 'class Item { get name(): string {return "s"} } const g = (): number => 3;'),
    [],
  );
});

test('创作源码与手写契约覆盖 Biome 排除的语法，生成脚本留在源端检查', () => {
  for (const file of [
    'metriccanvas-authoring/core/a.ts',
    'metriccanvas-authoring/core/page/validate.ts',
    'metriccanvas-authoring/contracts/authored/publication-contract.ts',
    'metriccanvas-authoring/test-harness/container_browser.mjs',
  ]) {
    assert.ok(inScope(file), file);
    assert.deepEqual(rules(file, 'if (a == b) debugger; obj.hasOwnProperty(key);'), [
      'no-double-equals',
      'no-debugger',
      'no-prototype-builtins',
    ]);
    assert.deepEqual(rules(file, 'if (a === b) Object.hasOwn(obj, key);'), []);
  }
  assert.equal(categoryOf('metriccanvas-authoring/test-harness/interaction_browser.mjs'), 'test');
  assert.equal(categoryOf('metriccanvas-authoring/core/data/x.ts'), 'product');
  assert.equal(inScope('metriccanvas-authoring/scripts/page-validation-bridge.mjs'), false);
  assert.equal(inScope('metriccanvas-authoring/skill/example/scripts/cli.mjs'), false);
});

function review(text, rule, file = 'probe.ts') {
  return scan(new Map([[file, text]])).filter((row) => row.rule === rule);
}

test('v5 目录直接子项包含未扫描路径，嵌套目录计一次，区分 50 与 51', () => {
  const tree = new Map([['src/sub/file.ts', 'run();']]);
  const paths = new Set(tree.keys());
  for (let i = 0; i < 49; i++) {
    paths.add('src/' + i + '.json');
  }
  paths.add('src/sub/path/image.svg');
  assert.deepEqual(scan(tree, paths), []);
  paths.add('src/final.md');
  const rows = scan(tree, paths);
  assert.deepEqual(
    rows.map((r) => [r.file, r.rule, r.level, r.detail]),
    [['src/', 'directory-size', 'hint', '51']],
  );
  assert.deepEqual(newFindings(rows, scan(tree, paths)), []);
  paths.add('src/new.txt');
  assert.equal(newFindings(rows, scan(tree, paths))[0].detail, '52');
  assert.deepEqual(newFindings(scan(tree, paths), rows), []);
});

test('v5 函数总行与有效语句行独立统计，扣除注释、空行和内部实现', () => {
  const body = (n) => 'function f() {\n' + '  run();\n'.repeat(n) + '}';
  assert.deepEqual(review(body(50), 'function-code-lines'), []);
  assert.equal(review(body(51), 'function-code-lines')[0].detail, '51');
  const long = (n) => 'function f() {\n' + '  // note\n'.repeat(n) + '}';
  assert.deepEqual(review(long(98), 'function-lines'), []);
  assert.equal(review(long(99), 'function-lines')[0].detail, '101');
  assert.deepEqual(review(long(99), 'function-code-lines'), []);
  const inner = 'function outer() {\n' + body(105) + '\n}';
  for (const id of ['function-lines', 'function-code-lines']) {
    assert.deepEqual(
      review(inner, id).map((r) => r.line),
      [2],
    );
  }
  assert.deepEqual(
    review('function f() {\n' + '  run(); use();\n'.repeat(50) + '}', 'function-code-lines'),
    [],
  );
});

test('v5 语句块、关键字、运算符及列表的定位和例外', () => {
  for (const [id, bad, needle, good] of [
    ['control-braces', 'if (a) go(); else { quit(); }', 'go', 'if (a) {} else if (b) {}'],
    ['control-braces', 'for (;;) go();', 'go', 'for (;;) { go(); }'],
    ['control-braces', 'do run(); while (x);', 'run', 'do {} while (x);'],
    ['control-braces', 'while (ok) work();', 'work', 'while (ok) {}'],
    ['opening-brace', 'function f()\n{}', '{', 'const cfg =\n  {};'],
    ['opening-brace', 'if (x)\n{}', '{', 'if (x) // why\n{}'],
    ['joined-clause', 'if (a) {}\nelse {}', 'else', 'if (a) {} else {}'],
    ['joined-clause', 'try {}\ncatch (e) {}', 'catch', 'try {} // reason\ncatch (e) {}'],
    ['operator-break', 'a\n  + b;', '+', 'a +\n  b;'],
    ['keyword-space', 'if(x) {}', '(', 'if (x) {}'],
    ['operator-space', 'a+b;', '+', '-a + -b;'],
    ['separator-space', 'call(a,b);', ',', 'call(a, b);'],
    ['explicit-semicolon', 'run()\n', ')', 'run();'],
    ['trailing-comma', 'const a = [\n  one\n];', 'one', 'const a = [\n  one,\n];'],
    ['trailing-comma', 'call(\n  one\n);', 'one', 'function f(\n  ...args: string[]\n) {}'],
    [
      'default-parameter-order',
      'function f(a = 0, b) {}',
      'a =',
      'function f(a, b = 1, ...rest) {}',
    ],
    ['logical-grouping', 'a || b && c;', '&&', 'a || (b && c);'],
  ]) {
    const at = bad.indexOf(needle);
    const lines = bad.slice(0, at).split('\n');
    assert.deepEqual(
      review(bad, id).map((r) => [r.line, r.col, r.level]),
      [[lines.length, lines.at(-1).length + 1, 'hint']],
      id + ' ' + bad,
    );
    assert.deepEqual(review(good, id), [], id + ' ' + good);
  }
  for (const source of ['x\n  .y();', 'const x = -a;', 'a?.b<T>(value);']) {
    for (const id of ['operator-break', 'operator-space']) {
      assert.deepEqual(review(source, id), []);
    }
  }
});

test('v5 注释、指令和物理行保留模板字面量与正则内容', () => {
  const text = [
    '//brief',
    '/*note*/',
    '// TODO: check',
    '/** docs */',
    '/// <reference types="node" />',
    '// -----',
    'const s = "//TODO";',
    'const url = /https?:\\/\\//;',
  ].join('\n');
  assert.deepEqual(
    review(text, 'comment-space').map((r) => r.line),
    [1, 2],
  );
  assert.deepEqual(
    review(text, 'review-todo').map((r) => r.line),
    [3],
  );
  const comment = '// ' + '@ts-';
  for (const tag of ['ignore', 'expect-error', 'nocheck', 'check']) {
    assert.equal(review(comment + tag, 'directive-reason').length, 1);
    assert.deepEqual(review(comment + tag + ': legacy declaration', 'directive-reason'), []);
  }
  assert.equal(review(comment + 'ignore: reason', 'review-ts-ignore', 'x.svelte.ts').length, 0);
  assert.equal(
    review(
      '<script lang="ts">' + comment + 'ignore: reason\n</script>',
      'review-ts-ignore',
      'X.svelte',
    ).length,
    1,
  );
  const template =
    'const raw = ' +
    String.fromCharCode(96) +
    'a\n\t//TODO\n\n\n\nz' +
    String.fromCharCode(96) +
    ';';
  for (const id of ['comment-space', 'review-todo', 'indentation', 'blank-lines']) {
    assert.deepEqual(review(template, id), []);
  }
  assert.deepEqual(
    review('  go();\n   run();\n\tgo();', 'indentation').map((r) => r.line),
    [2, 3],
  );
  assert.deepEqual(review('a();\n\n\nb();', 'blank-lines'), []);
  assert.equal(review('a();\n\n\n\nb();', 'blank-lines')[0].line, 4);
  assert.equal(review('function f() {\n\n  run();\n}', 'block-padding')[0].line, 2);
  assert.equal(review('// ' + '字'.repeat(158), 'line-width')[0].col, 161);
  assert.deepEqual(review('// ' + '😀'.repeat(157), 'line-width'), []);
});

test('v5 字符串、属性、TS 成员和正则的语法边界', () => {
  for (const [id, bad, good] of [
    ['single-quotes', 'const s = "x";', 'const s = "don\'t";'],
    [
      'property-quotes',
      "const a = { 'title': x };",
      "const a = { 'x-y': x, ['title']: v, '1': z };",
    ],
    [
      'property-shorthand',
      'const item = { value: value };',
      'const item = { name: value, __proto__: __proto__ };',
    ],
    [
      'type-separator',
      'interface A { a: number, b: string }',
      'type A = { a: number; b: string };',
    ],
    ['type-separator', 'type A = {\n a: number\n};', 'interface A {\n a: number;\n}'],
    ['complex-array', 'type Values = (A | B)[];', 'type Values = readonly T[];'],
    ['regex-space', 'const r = /a  b/;', 'const r = /[  ]a {2}\\s\\s/;'],
    ['regex-capture', 'const r = /(a)\\1/;', 'const r = /(?:a)(?<tag>b)(?=z)\\(x[()]/;'],
  ]) {
    assert.equal(review(bad, id).length, 1, id);
    assert.deepEqual(review(good, id), [], id);
  }
  assert.deepEqual(review('const node = <div title="hello" />;', 'single-quotes', 'x.tsx'), []);
  assert.deepEqual(review('({ value: value } = data);', 'property-shorthand'), []);
});

test('v5 Svelte 位置、模板括号、逐次增量与语句自动终止', () => {
  const input =
    '<script lang="ts">\r\n  if (x) go();\r\n</script>\r\n<button onclick={() => { if (ok) run(); }}>Go</button>';
  const results = review(input, 'control-braces', 'P.svelte');
  assert.deepEqual(
    results.map((r) => [r.line, r.col]),
    [
      [2, 10],
      [4, input.split('\n')[3].indexOf('run') + 1],
    ],
  );
  assert.deepEqual(review(input, 'explicit-semicolon', 'P.svelte'), []);
  assert.deepEqual(newFindings(results, review('\n' + input, 'control-braces', 'P.svelte')), []);
  assert.deepEqual(review('go()\n  (input);', 'explicit-semicolon'), []);
});

test('v5 校准首尾空白、文档注释、代码注释与物理换行', () => {
  assert.deepEqual(review('/**\n * text\n */\nconst n = 1;', 'indentation'), []);
  assert.deepEqual(review('run();\n\n\n', 'blank-lines'), []);
  assert.deepEqual(
    review('// example: const a = 1;\n/** const b = 2; */', 'review-code-comment'),
    [],
  );
  assert.equal(review('// const a = 1;', 'review-code-comment')[0].line, 1);
  assert.deepEqual(review('run();\r'.repeat(2000), 'max-file-lines'), []);
  assert.equal(review('run();\r'.repeat(2001), 'max-file-lines')[0].detail, '2001');
  assert.equal(review('interface Item {\n\n  id: number;\n}', 'block-padding')[0].line, 2);
});

test('v5 括号、赋值和类型成员顺序覆盖明确语法位置', () => {
  for (const [id, bad, good] of [
    ['parenthesis-space', 'if ( flag ) {}', 'if (\n  flag\n) {}'],
    ['parenthesis-space', 'call( x);', 'call(/* note */ x);'],
    ['initializer-space', 'const x=1;', 'const x = -1;'],
    ['member-order', 'class A { run() {} x = 1; }', 'class A { x = 1; constructor() {} run() {} }'],
    [
      'member-order',
      'interface A { run(): void; id: number }',
      'interface A { id: number; run(): void }',
    ],
  ]) {
    assert.equal(review(bad, id).length, 1, id);
    assert.deepEqual(review(good, id), [], id);
  }
  assert.deepEqual(review('function f(this: Ctx,{x},b,c,d,...rest) {}', 'max-params'), []);
  assert.equal(review('function f(this: Ctx,{x},b,c,d,e,...rest) {}', 'max-params')[0].detail, '6');
});

test('v5 解构剩余项不建议非法尾逗号，声明标签不要求脚本分号', () => {
  for (const text of ['([...rest\n] = list);', '({...rest\n} = source);']) {
    assert.deepEqual(review(text, 'trailing-comma'), []);
  }
  assert.deepEqual(review('{const x = source}', 'explicit-semicolon', 'P.svelte'), []);
});

function projectFixture(t, sources) {
  const scratch = join(ROOT, '.scratch');
  mkdirSync(scratch, { recursive: true });
  const base = mkdtempSync(join(scratch, 'r10-project-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const config = join(base, 'tsconfig.json');
  const write = (name, text) => writeFileSync(join(base, name), text);
  write(
    'base.json',
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        strict: true,
        types: [],
        skipLibCheck: true,
        baseUrl: '.',
        paths: { '@lib': ['./lib.ts'] },
      },
    }),
  );
  write('tsconfig.json', JSON.stringify({ extends: './base.json', include: ['*.ts', '*.svelte'] }));
  for (const [name, text] of Object.entries(sources)) {
    write(name, text);
  }
  const run = (...args) => {
    const result = spawnSync(process.execPath, [SCRIPT, '--project', config, '--json', ...args], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.ok(result.stdout, result.stderr);
    return { status: result.status, ...JSON.parse(result.stdout) };
  };
  return { run, write, config };
}

test('v6 真实项目按绑定判定遮蔽、重赋值和全局 undefined，修复后重新取树', (t) => {
  const fixture = projectFixture(t, {
    'lib.ts': 'export const value = 2;',
    'main.ts': [
      "import { value as input } from '@lib';",
      'let fixed = 1;',
      'let changed = 1;',
      'const update = () => changed++;',
      'let { a, b } = { a:1, b:2 };',
      '({ b } = { b: 3 });',
      'let object = { key: 1 }; object.key++;',
      'let next = 0; (next as number) = 2;',
      'function run(input: number, state: { x: number }) {',
      '  ({ input } = { input: 2 });',
      '  state.x++;',
      '  return input;',
      '}',
      'let missing: string | undefined = undefined;',
      'missing = String(input);',
      'function local(undefined: string) { const ok = undefined; return ok; }',
      'type Item = string; function shadowType(Item: string) { return Item; }',
      'for (let i = 0; i < 2; i++) run(i, object as unknown as {x:number});',
    ].join('\n'),
  });
  const result = fixture.run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(result.unresolved, []);
  const locations = (rule) =>
    result.hints.filter((r) => r.rule === rule).map((r) => [r.line, r.col]);
  assert.deepEqual(locations('prefer-const'), [
    [2, 5],
    [7, 5],
  ]);
  assert.deepEqual(locations('binding-shadow'), [[9, 14]]);
  assert.deepEqual(locations('parameter-write'), [[10, 6]]);
  assert.deepEqual(locations('undefined-initializer'), [[14, 35]]);
  fixture.write('main.ts', "import { value as input } from '@lib';\nconst fixed = input;");
  const clean = fixture.run();
  assert.equal(clean.status, 0);
  assert.deepEqual(clean.hints, []);
});

test('v6 类型别名、内置构造、约束和方法签名保留真实来源', (t) => {
  const { run } = projectFixture(t, {
    'lib.ts': 'export type Box = String;\nexport type Callable = Function;',
    'main.ts': [
      "import type { Box as Text, Callable } from '@lib';",
      'const label: Text = "valid";',
      'const call: Callable = () => label;',
      'type Empty = {};',
      'type Valid<T extends {}> = T & {};',
      'const wrap = Number; const box = new wrap(123);',
      'const slots = new Array(5);',
      'const entries = new Array<string>();',
      'class Boolean {} const local: Boolean = new Boolean();',
      'interface Options { method(): void; handler: () => void }',
      'class Chain { next(): Chain { return this; } ok(): this { return this; } }',
      'const typed: () => string = () => "ok";',
      'const inferred = () => 123;',
      'function over(x: number): number;',
      'function over(x: number) { return x; }',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) =>
    result.hints.filter((r) => r.rule === rule && r.file.endsWith('main.ts')).map((r) => r.line);
  assert.deepEqual(lines('wrapper-type'), [2]);
  assert.deepEqual(lines('broad-type'), [3, 4]);
  assert.deepEqual(lines('builtin-construction'), [6, 8]);
  assert.deepEqual(lines('method-signature'), [10]);
  assert.deepEqual(lines('return-this'), [11]);
  const missing = result.hints.filter((r) => r.rule === 'implementation-return-type');
  assert.deepEqual(
    missing.map((r) => [r.line, r.detail]),
    [
      [3, 'inferred'],
      [12, 'contextual'],
      [13, 'inferred'],
      [15, 'overload'],
    ],
  );
  assert.equal(result.returns.explicit, 2);
});

test('v6 缺项目、解析错误、缺模块、禁用检查、空项目都返回未决', (t) => {
  const { run, write } = projectFixture(t, {
    'main.ts': 'import { missing } from "./none"; export const item = missing;',
  });
  const result = run();
  assert.equal(result.status, 2);
  assert.equal(result.state, 'unresolved');
  assert.ok(result.unresolved.some((r) => r.code === 2307));
  assert.deepEqual(result.hints, []);
  write('main.ts', 'const = ;');
  assert.equal(run().status, 2);
  write('main.ts', 'export const ok = true;');
  write('tsconfig.json', '{"compilerOptions":{"noCheck":true}}');
  assert.equal(run().status, 2);
  write('tsconfig.json', '{"include":["empty/*.ts"]}');
  assert.equal(run().status, 2);
  write('tsconfig.json', '{"extends":"./unknown.json"}');
  assert.equal(run().status, 2);
  assert.throws(() => parseArgs(['--project', 'probe.json', '--head', 'HEAD']));
  assert.throws(() => parseArgs(['--project', 'probe.json', '--base', 'HEAD']));
});

test('v6 配置列入组件时留下未决，并保留可验证的 TS 根与声明上下文', (t) => {
  const { run, write } = projectFixture(t, {
    'main.ts': 'export let item = 1;',
    'contracts.d.ts': 'declare const extra: string;',
    'view.svelte': '<p>hello</p>',
  });
  const partial = run();
  assert.equal(partial.status, 2);
  assert.equal(partial.state, 'partial-ts');
  assert.equal(partial.files, 1);
  assert.ok(partial.roots[0].endsWith('/main.ts'));
  assert.ok(partial.context[0].endsWith('/contracts.d.ts'));
  assert.ok(
    partial.unresolved.some(
      (item) => item.file?.endsWith('/view.svelte') && item.code === 'svelte',
    ),
  );
  assert.deepEqual(
    partial.hints.map((r) => r.rule),
    ['mutable-export', 'prefer-const'],
  );
  write('main.ts', '// @ts-' + 'nocheck\nexport let item = 1;');
  const disabled = run();
  assert.equal(disabled.state, 'unresolved');
  assert.ok(disabled.unresolved.some((item) => item.code === 'disabled-file'));
  assert.deepEqual(disabled.hints, []);
});

test('v6 可选成员严格区分缺省与显式 undefined，识别别名及对象类型', (t) => {
  const { run, write } = projectFixture(t, {
    'main.ts': [
      'type Maybe = string | undefined;',
      'type Data = { name?: Maybe; required: Maybe };',
      'type Flags = { [P in "a" | "b"]: boolean };',
      'type Variant = { value: 1 } | { value: 2 };',
      'function f(required: Maybe, item?: string | undefined): void {}',
      'interface Other { name?: string; value?: undefined }',
      'export {};',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints.map((r) => [r.rule, r.line, r.detail]),
    [
      ['interface-candidate', 2, ''],
      ['optional-undefined', 2, 'alias'],
      ['optional-undefined', 5, 'direct'],
    ],
  );
  write(
    'tsconfig.json',
    JSON.stringify({
      extends: './base.json',
      compilerOptions: { exactOptionalPropertyTypes: true },
      include: ['*.ts'],
    }),
  );
  const exact = run();
  assert.equal(exact.status, 0);
  assert.deepEqual(
    exact.hints.filter((r) => r.rule === 'optional-undefined').map((r) => r.line),
    [5],
  );
});

test('v6 跨文件脚本写入和参数遮蔽按同一符号集合核对', (t) => {
  const { run } = projectFixture(t, {
    'a.ts': 'let shared = 1;\nlet stable = 2;',
    'b.ts': 'shared++;\nfunction inc(stable: number): number { return ++stable; }',
  });
  const result = run();
  assert.equal(result.status, 0);
  assert.deepEqual(
    result.hints.filter((r) => r.rule === 'prefer-const').map((r) => r.line),
    [2],
  );
  assert.deepEqual(
    result.hints.filter((r) => r.rule === 'binding-shadow').map((r) => r.line),
    [2],
  );
});

test('v6 仅副作用的缺失导入与依赖文件禁用检查都不得报已扫描', (t) => {
  const { run, write } = projectFixture(t, {
    'main.ts': "import './absent'; export const ok = true;",
  });
  const missing = run();
  assert.equal(missing.status, 2);
  assert.ok(missing.unresolved.some((r) => r.code === 2307));
  write('tsconfig.json', JSON.stringify({ extends: './base.json', files: ['main.ts'] }));
  write('dep.ts', '// @ts-' + 'nocheck\nexport const dep=1;');
  write('main.ts', "export { dep } from './dep';");
  const disabled = run();
  assert.equal(disabled.status, 2);
  assert.ok(
    disabled.unresolved.some((r) => r.file?.endsWith('dep.ts') && r.code === 'disabled-file'),
  );
});

test('v6 对象方法的上下文签名与箭头自身的显式注解分列，JS 不得套用 TS 改法', (t) => {
  const { run, write } = projectFixture(t, {
    'main.ts': [
      'type Api = { read: () => number };',
      'const api: Api = { read(){ return 1; } };',
      'const fn: () => number = (): number => 1;',
      'const items = [1].map(x => x + 1);',
      'async function value() { return 1; }',
      'function* generate() { yield 1; }',
    ].join('\n'),
    'source.js': 'export function valid() { return 1; }',
  });
  write(
    'tsconfig.json',
    JSON.stringify({
      extends: './base.json',
      compilerOptions: { noEmit: true, allowJs: true, checkJs: true },
      include: ['*.ts', '*.js'],
    }),
  );
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.equal(result.files, 2);
  assert.deepEqual(result.returns, { explicit: 1, contextual: 2, overload: 0, inferred: 2 });
  assert.ok(result.hints.every((r) => r.file.endsWith('/main.ts')));
  assert.throws(() => parseArgs(['--project', 'a.json', '--project', 'b.json']));
  write(
    'tsconfig.json',
    JSON.stringify({
      extends: './base.json',
      compilerOptions: { noEmit: true, allowJs: true },
      include: ['*.js'],
    }),
  );
  assert.ok(run().unresolved.some((row) => row.code === 'unchecked-js'));
});

test('v7 按绑定检查命名，保留解构契约、组件和普通常量', () => {
  const source = [
    'class chart_view { WrongMethod(data_value: string) {} }',
    'function Make_Page(row_id: string) { return row_id; }',
    'const { external_name: local_name, raw_name } = data;',
    'const MAX_COUNT = 20; const ONE = 1;',
    'const options = { default: 1, "class": 2, defaultValue: 3 };',
    'const _private = 1; const $state = 2;',
    'class ChartView { renderItem(input: string) {} }',
  ].join('\n');
  const at = (rule) => review(source, rule).map((r) => [r.line, r.col]);
  assert.deepEqual(at('class-name'), [[1, 7]]);
  assert.deepEqual(at('function-name'), [
    [1, 20],
    [2, 10],
  ]);
  assert.deepEqual(at('binding-name'), [
    [1, 32],
    [2, 20],
    [3, 24],
  ]);
  assert.deepEqual(at('number-name'), [[4, 29]]);
  assert.deepEqual(at('reserved-key'), [
    [5, 19],
    [5, 31],
  ]);
  assert.deepEqual(
    review('function Panel(){ return <aside/>; }', 'function-name', 'panel.tsx'),
    [],
  );
  assert.deepEqual(review('function Widget() {} new Widget();', 'function-name'), []);
  assert.deepEqual(
    review('function widget() {} new widget();', 'class-name').map((r) => r.col),
    [10],
  );
  assert.deepEqual(review('const parseCSV = (rawData) => rawData;', 'binding-name'), []);
  assert.deepEqual(
    review('<script lang="ts">let user_info = 1;</script>', 'binding-name', 'Panel.svelte').map(
      (r) => [r.line, r.col],
    ),
    [[1, 23]],
  );
});

test('v7 文件名和大小写冲突仅取已纳入的源码，保留框架文件', () => {
  const files = [
    'src/Bad_name.ts',
    'src/ChartItem.svelte',
    'src/chart-panel.svelte',
    'src/+page.svelte',
    'src/+layout.ts',
    'src/item.test.ts',
    'src/file.ts',
    'src/File.ts',
  ];
  const rows = scan(new Map(files.map((file) => [file, ''])));
  assert.deepEqual(
    rows.filter((r) => r.rule === 'file-name').map((r) => r.file),
    ['src/Bad_name.ts', 'src/chart-panel.svelte', 'src/File.ts'],
  );
  assert.deepEqual(
    rows
      .filter((r) => r.rule === 'path-case')
      .map((r) => r.file)
      .sort(),
    ['src/File.ts', 'src/file.ts'],
  );
  assert.deepEqual(
    rows.filter((r) => r.level === 'hard'),
    [],
  );
  assert.deepEqual(scan(new Map([['src/a.ts', '']]), new Set(['src/a.ts', 'src/A.ts'])), []);
});

test('v7 尾随说明和脱离声明的文档注释区分文件头、工具指令、字面量和独立分区', () => {
  const source = [
    '/** File header */',
    '',
    'const a = 1; // explains a',
    'const b = "// text";',
    '// region separate',
    'const c = /a/; // region generated',
    '/** Explains d */',
    '',
    'const d = 4;',
    '/** Explains e */',
    'const e = 5;',
  ].join('\n');
  assert.deepEqual(
    review(source, 'trailing-comment').map((r) => [r.line, r.col]),
    [[3, 14]],
  );
  assert.deepEqual(
    review(source, 'detached-doc').map((r) => [r.line, r.col]),
    [[7, 1]],
  );
  assert.deepEqual(review('const a = /* inline */ 1;', 'trailing-comment'), []);
  assert.deepEqual(review('const p = "a"; // @ts-' + 'check', 'trailing-comment'), []);
});

test('v7 导入分组和命名空间提示保留副作用与环境声明', () => {
  const source = [
    "import x from './local';",
    "import y from 'external';",
    "import z from 'node:fs';",
    "import './init';",
    "import { join } from 'node:path';",
    "import type { Local } from './types';",
    "import w from 'external';",
    'namespace LocalApi { export const version = 1; }',
    'declare namespace Host { interface Type {} }',
    "declare module 'host' { export function read(): string; }",
  ].join('\n');
  assert.deepEqual(
    review(source, 'import-group').map((r) => r.line),
    [2, 3],
  );
  assert.deepEqual(
    review(source, 'namespace-declaration').map((r) => r.line),
    [8],
  );
});

test('v7 解析布尔符号和可变导出，区分对象内容、快照值和转出别名', (t) => {
  const { run } = projectFixture(t, {
    'lib.ts': 'export let value = 1;\nvalue++;\nexport const settings = { a: 1 }; settings.a++;',
    'main.ts': [
      "export { value as total, settings } from '@lib';",
      'let seen = 0; seen++; export { seen as count };',
      'export default seen;',
      'const isNotReady = true;',
      'const notFound = "missing";',
      'function valid(noData: boolean, isReady: boolean) {return noData || isReady;}',
    ].join('\n'),
    'barrel.ts': "export * from './lib';",
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const matches = (rule) =>
    result.hints
      .filter((r) => r.rule === rule)
      .map((r) => [r.file.split('/').at(-1), r.line])
      .sort();
  assert.deepEqual(matches('mutable-export'), [
    ['barrel.ts', 1],
    ['lib.ts', 1],
    ['main.ts', 1],
    ['main.ts', 2],
  ]);
  assert.deepEqual(matches('negative-boolean-name'), [
    ['main.ts', 4],
    ['main.ts', 6],
  ]);
});

test('v7 仅类型引用按符号区分同名局部、运行时、重新导出和混合导入', (t) => {
  const { run } = projectFixture(t, {
    'lib.ts':
      'export class Text {} export class Keep {} export class Exported {} export class Mixed {} export class Base {}',
    'main.ts': [
      "import { Text as Label, Keep, Exported, Mixed, Base } from '@lib';",
      "import type { Text } from './lib';",
      'type Name = Label;',
      'function local(Label: number) {return Label;}',
      'const keep: Keep = new Keep();',
      'type Reused = Exported; export { Exported };',
      'type Other = Mixed; const value = { Mixed };',
      'class Child extends Base {}',
      'type T = Text;',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints.filter((r) => r.rule === 'type-only-import').map((r) => [r.line, r.col]),
    [[1, 18]],
  );
});

test('v7 真实包声明检视保留内置模块、别名和近邻清单，动态导入按包根判定', (t) => {
  const { run, write } = projectFixture(t, {
    'package.json': JSON.stringify({ name: 'fixture', type: 'module' }),
    'lib.ts': 'export const number = 1;',
    'main.ts': [
      "import {number} from '@lib';",
      "import type { Node } from 'typescript';",
      'export type Alias = Node;',
      "const load = () => import('typescript');",
      'const dynamic = (id:string) => import(id);',
      'function require(name:string) {return name;}',
      "const local = require('other');",
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints.filter((r) => r.rule === 'undeclared-dependency').map((r) => [r.line, r.detail]),
    [
      [2, 'typescript'],
      [4, 'typescript'],
    ],
  );
  write('package.json', JSON.stringify({ name: 'fixture', devDependencies: { typescript: '*' } }));
  const declared = run();
  assert.equal(declared.status, 0);
  assert.deepEqual(
    declared.hints.filter((r) => r.rule === 'undeclared-dependency'),
    [],
  );
});

test('v7 常量函数、构造器别名、组件引用和嵌套协议字段不按普通局部变量或自定义键报告', () => {
  const declarations = [
    'const DEFAULT_READER = () => "en";',
    'const BrowserWorker = window.Worker;',
    'const ExcelJS = createRequire(path)("exceljs");',
    'let DevView = $state<Component | null>(null);',
    'const fixtures: Input[] = [{ case: "a" }];',
    'const payload: Row = { default: 1 };',
    'const rules = { list: [{ enum: ["a"] }] };',
    'const Data = 2;',
  ].join('\n');
  assert.deepEqual(review(declarations, 'reserved-key'), []);
  assert.deepEqual(review(declarations, 'function-name'), []);
  assert.deepEqual(
    review(declarations, 'binding-name').map((r) => r.line),
    [8],
  );
  assert.deepEqual(
    review(
      "import x from './x'; import {type Model} from './types'; import y from 'node:path';",
      'import-group',
    ),
    [],
  );
});

test('v7 相对路径拼写按同次源码树核实，路径变动不能复用旧结果', () => {
  const edges =
    "import Item from './item.svelte';\nexport { load } from './Data.js';\nconst view = () => import('./Panel');";
  const source = new Map([
    ['src/main.ts', edges],
    ['src/Item.svelte', ''],
    ['src/data.ts', ''],
    ['src/panel/index.ts', ''],
  ]);
  const cache = new Map();
  const locations = () =>
    scan(source, source.keys(), cache)
      .filter((r) => r.rule === 'import-case')
      .map((r) => [r.line, r.col]);
  assert.deepEqual(locations(), [
    [1, 18],
    [2, 22],
    [3, 27],
  ]);
  source.delete('src/Item.svelte');
  source.set('src/item.svelte', '');
  assert.deepEqual(locations(), [
    [2, 22],
    [3, 27],
  ]);
  source.delete('src/data.ts');
  source.set('src/Data.ts', '');
  source.delete('src/panel/index.ts');
  assert.deepEqual(locations(), []);
});

test('v7 根开发依赖仅在测试归属内继承，产品源仍需所属包声明', (t) => {
  const { run } = projectFixture(t, {
    'package.json': JSON.stringify({ name: 'fixture', type: 'module' }),
    'probe.test.ts': "import type { Node } from 'typescript'; export type TestNode = Node;",
    'main.ts': "import type { Node } from 'typescript'; export type ProductNode = Node;",
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints
      .filter((r) => r.rule === 'undeclared-dependency')
      .map((r) => [r.file.split('/').at(-1), r.detail]),
    [['main.ts', 'typescript']],
  );
});

test('v8 同步比较、字面量与浮点提示按操作数定位并保留括号', () => {
  const source = [
    'if (0 === count) {}',
    'if ((ratio / 2) === goal) {}',
    'if (read() === read()) {}',
    'if (candidate !== candidate) {}',
    'if (value === Number.NaN) {}',
    'if (value == NaN) {}',
    'if (count > 0) {}',
    'if (value === 1.25) {}',
    'if (name + "!" === expected) {}',
    'const text = "hello" + " world";',
    'if (obj.n === obj.n) {}',
    'if (11 / 2 < value) {}',
  ].join('\n');
  const at = (rule) => review(source, rule).map((r) => [r.line, r.col]);
  assert.deepEqual(at('literal-first'), [[1, 5]]);
  assert.deepEqual(at('float-equality'), [
    [2, 17],
    [8, 11],
  ]);
  assert.deepEqual(at('self-comparison'), [[4, 15]]);
  assert.deepEqual(at('nan-comparison'), [
    [5, 15],
    [6, 14],
  ]);
  assert.deepEqual(at('string-concat'), [[9, 10]]);
  assert.deepEqual(
    review('const text = "a" + name + "b";', 'string-concat').map((r) => r.col),
    [18],
  );
  assert.deepEqual(
    review('{#if 0 === count}<p>none</p>{/if}', 'literal-first', 'Data.svelte').map((r) => r.col),
    [6],
  );
});

test('v8 遍历展开、逐项复制和重复判空只看可确定的语法形态', () => {
  const source = [
    'for (const x of [...rows]) out.push(x);',
    'for (const x of rows) { out.push(x); }',
    'for (const x of rows) { out.push(x.id); }',
    'for (const x of [...a, ...b]) { if(x) out.push(x); }',
    'const maybe = item && item.name;',
    'const guarded = obj.child && obj.child.key;',
    'const dynamic = get() && get().key;',
    'const written = [...rows];',
  ].join('\n');
  const lines = (rule) => review(source, rule).map((r) => r.line);
  assert.deepEqual(lines('spread-iteration'), [1]);
  assert.deepEqual(lines('array-copy-loop'), [1, 2]);
  assert.deepEqual(lines('optional-access'), [5]);
});

test('v8 基于真实类型区分真值条件、可空逻辑或、数组成员和可点访问属性', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'type Dict = { [key:string]: number };',
      'function use(x: string | null, n: number, ok:boolean, a:number[], dict:Dict, row:{id:string}) {',
      ' if(x){const present=x || "none";}',
      ' if(n) return "v" + n;',
      ' if(ok) return row["id"];',
      ' const indexed = dict["id"];',
      ' const total = a.length + a[0];',
      ' const safe = x ?? "none";',
      ' const count = n || 1;',
      ' return x || "empty";',
      '}',
      'export {};',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) => result.hints.filter((r) => r.rule === rule).map((r) => r.line);
  assert.deepEqual(lines('truthiness'), [3, 4]);
  assert.deepEqual(lines('nullable-or'), [10]);
  assert.deepEqual(lines('mixed-addition'), [4]);
  assert.deepEqual(lines('static-property-key'), [5]);
  assert.deepEqual(lines('array-extra-key'), []);
});

test('v8 数字转换与派生类型按标准库符号消歧，数组扩展成员区分正常 API', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'interface TaggedArray extends Array<string> { tag: string }',
      'function consume(items: TaggedArray, text: string) {',
      '  const meta=items.tag;',
      '  const first=items[0];',
      '  items.map(item=>item);',
      '  return parseInt(text,10)+Number(text);',
      '}',
      'function fake(Number:(s:string)=>number){return Number("2");}',
      'type Person = {id:string,name:string};',
      'type Key = Pick<Person,"id">;',
      'namespace Scope { export type Pick<T> = T; type Name = Pick<string>; }',
      'export {};',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) => result.hints.filter((r) => r.rule === rule).map((r) => r.line);
  assert.deepEqual(lines('array-extra-key'), [3]);
  assert.deepEqual(lines('numeric-conversion'), [6, 6]);
  assert.deepEqual(lines('derived-utility-type'), [10]);
});

test('v8 同名局部、解构键和注释不能引发全局 NaN 判断', () => {
  const source =
    'function test(NaN: number, Number: { NaN: number }) { return NaN === Number.NaN; }';
  assert.deepEqual(review(source, 'nan-comparison'), []);
  assert.deepEqual(
    review('const { flag: NaN } = input; if (value === NaN) {}', 'nan-comparison'),
    [],
  );
  assert.deepEqual(review('const token = "value === NaN"; // value === NaN', 'nan-comparison'), []);
  assert.equal(
    review('const { NaN: local } = input; if (value === NaN) {}', 'nan-comparison').length,
    1,
  );
});

test('v9 仅在真实组件存在且 TS 依赖闭包可隔离时恢复独立根，保留未决和退出 2', (t) => {
  const { run } = projectFixture(t, {
    'view.svelte': '<p>ok</p>',
    'adapter.ts': "export { default as View } from './view.svelte';",
    'consumer.ts': "export { View } from './adapter';",
    'dynamic.ts': "export const load = () => import('./consumer');",
    'types.ts': "export type View = typeof import('./consumer').View;",
    'safe.ts': 'export function stable() {return 1;}',
  });
  const result = run();
  assert.equal(result.status, 2);
  assert.equal(result.state, 'partial-ts');
  assert.deepEqual(
    result.roots.map((f) => f.split('/').at(-1)),
    ['safe.ts'],
  );
  assert.deepEqual(result.excludedRoots.map((f) => f.split('/').at(-1)).sort(), [
    'adapter.ts',
    'consumer.ts',
    'dynamic.ts',
    'types.ts',
  ]);
  assert.deepEqual(
    result.unresolved.map((item) => item.code),
    ['svelte', 2307],
  );
  assert.deepEqual(
    result.hints.map((row) => row.rule),
    ['exported-return-type'],
  );
});

test('v9 缺组件、普通错误、全局增强和未登记禁用源均不得局部放行', (t) => {
  const { run, write } = projectFixture(t, {
    'view.svelte': '<p>ok</p>',
    'safe.ts': 'export function stable() {return 1;}',
    'adapter.ts': "export { default as Missing } from './missing.svelte';",
  });
  const unresolved = () => {
    const result = run();
    assert.equal(result.status, 2);
    assert.equal(result.state, 'unresolved');
    assert.deepEqual(result.hints, []);
  };
  unresolved();
  write(
    'adapter.ts',
    "export {default as View} from './view.svelte'; export const bad: number = 'wrong';",
  );
  unresolved();
  write(
    'adapter.ts',
    "export {default as View} from './view.svelte'; declare global { interface Window { extra: string; } }",
  );
  unresolved();
  write('adapter.ts', '// @ts-' + 'nocheck\nexport const wrapped = 2;');
  unresolved();
});

test('v9 类型指令绕过模块图时二次 Program 复核拒绝恢复，循环依赖完整排除', (t) => {
  const { run, write } = projectFixture(t, {
    'view.svelte': '<p>ok</p>',
    'adapter.ts': "export { default as View } from './view.svelte';",
    'a.ts': "import './b'; import './adapter'; export function a() { return 1; }",
    'b.ts': "import './a'; export function b() {return 2;}",
    'safe.ts': 'export function safe() {return 3;}',
  });
  const partial = run();
  assert.equal(partial.status, 2);
  assert.deepEqual(partial.excludedRoots.map((f) => f.split('/').at(-1)).sort(), [
    'a.ts',
    'adapter.ts',
    'b.ts',
  ]);
  write('safe.ts', '/// <reference path="./adapter.ts" />\nexport function safe() {return 3;}');
  const failed = run();
  assert.equal(failed.state, 'unresolved');
  assert.equal(failed.status, 2);
  assert.deepEqual(failed.roots, []);
  assert.deepEqual(failed.hints, []);
});

test('v10 finally 异常退出保留内层循环、局部跳转、嵌套函数与可捕获异常', () => {
  const source = [
    'function read(ok: boolean) {',
    ' outer: while (ok) {',
    '   try { work(); } finally {',
    '     if(ok) return 1;',
    '     if(!ok) break outer;',
    '     if(ok) continue;',
    '     while (ok) { if(ok) break; continue; }',
    '     switch(ok) { case false: break; }',
    '     try { throw new Error(); } catch(error){ report(error); }',
    '     const done = () => { return 2; };',
    '     throw new Error("failed");',
    '   }',
    ' }',
    '}',
  ].join('\n');
  assert.deepEqual(
    review(source, 'finally-exit').map((r) => [r.line, r.col]),
    [
      [4, 13],
      [5, 14],
      [6, 13],
      [11, 6],
    ],
  );
  assert.deepEqual(
    review('function f(){ try { return; } finally { inner: { break inner; } } }', 'finally-exit'),
    [],
  );
});

test('v10 无说明空捕获、抛出字面量、同函数混合返回与 this 引用位置', () => {
  const source = [
    'try { start(); } catch {}',
    'try { start(); } catch { /* user cancelled */ }',
    'function read(flag: boolean) { if(flag) return 1; return; }',
    'function outer() { const inner=()=>{ return; }; return 1; }',
    'function run() {throw "missing";}',
    'function runSafe(){ throw new Error("missing"); }',
    'class Handler { start() { const self = this; return () => self; } }',
  ].join('\n');
  const lines = (rule) => review(source, rule).map((r) => r.line);
  assert.deepEqual(lines('empty-catch'), [1]);
  assert.deepEqual(lines('literal-throw'), [5]);
  assert.deepEqual(lines('mixed-return'), [3]);
  assert.deepEqual(lines('this-alias'), [7]);
});

test('v10 项目定位隐式 arguments、Promise 拒绝和标准函数构造，区分局部同名与错误实例', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export function input() {return arguments.length;}',
      'const obj={arguments:2}; const size=obj.arguments;',
      'const maker=Function; const fn=maker("return 1");',
      'function local(Function:()=>void) {Function();}',
      'const fail=Promise.reject("cancelled");',
      'const safe=Promise.reject(new Error("cancelled"));',
      'function fake(Promise:{reject:(value:string)=>void}) {Promise.reject("cancelled");}',
      'function cancelled(reason: unknown) {return Promise.reject(reason);}',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) => result.hints.filter((r) => r.rule === rule).map((r) => r.line);
  assert.deepEqual(lines('implicit-arguments'), [1]);
  assert.deepEqual(lines('function-constructor'), [3]);
  assert.deepEqual(lines('primitive-rejection'), [5]);
});
test('v10 形参解构只提示相邻同一对象直接读取的不同成员', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'type Input = {x:number; y:number;};',
      'export function inspect(input: Input, other: Input){',
      ' const first=input.x;',
      ' const second=input.y;',
      ' const copy=input.y;',
      ' const third=other.x;',
      ' other.y++;',
      ' const fourth=other.y;',
      ' const local={...input};',
      ' const x=local.x; const y=local.y;',
      '}',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints
      .filter((item) => item.rule === 'parameter-reads')
      .map((item) => [item.line, item.col]),
    [[4, 15]],
  );
});

test('v11 全局执行入口和原生对话框按标准库声明识别，保留本地包装、定时器回调和不确定值', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export const evaluate=globalThis.eval;',
      'evaluate("0");',
      'const defer=window.setTimeout; defer("0",100);',
      'setInterval(()=>{},100);',
      'window.alert("hello");',
      'const ask=confirm; ask("ready");',
      'window.prompt("name");',
      'function local(alert:()=>void,setTimeout:(text:string)=>void){ alert(); setTimeout("test"); }',
      'const mock={eval(value:string){return value;},prompt(){}}; mock.eval("0"); mock.prompt();',
      'function uncertain(handler: TimerHandler){setTimeout(handler,0);}',
      'function callback(fake:typeof globalThis.eval){fake("data");}',
      'eval("0");',
      'function mimic(view: Window) { view.alert(); view.setTimeout("noop",0); }',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) =>
    result.hints.filter((item) => item.rule === rule).map((item) => item.line);
  assert.deepEqual(lines('global-eval'), [2, 12]);
  assert.deepEqual(lines('timer-string'), [3]);
  assert.deepEqual(lines('native-dialog'), [5, 6, 7]);
});

test('v11 控制台只提示产品来源的标准库方法，并保留测试、工具和局部同名对象', (t) => {
  const { config } = projectFixture(t, {
    'main.ts': [
      'export const log=console.log;',
      'log("hello");',
      'globalThis.console.warn("reason");',
      'function local(console: {log: () => void}){console.log();}',
      'function mimic(logger: Console) { logger.log("transcript"); }',
    ].join('\n'),
  });
  for (const category of ['product', 'script', 'test']) {
    const result = reviewProject(ROOT, config, RULESET_VERSION, () => category);
    assert.deepEqual(result.unresolved, []);
    assert.deepEqual(
      result.hints.filter((item) => item.rule === 'product-console').map((item) => item.line),
      category === 'product' ? [2, 3] : [],
    );
  }
});

test('v11 原型写入与手工继承区分读取、局部构造器和非原型对象', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export const proto=Array.prototype;',
      'proto.reverse=Array.prototype.reverse;',
      'Object.defineProperty(String.prototype,"tag",{value:"item"});',
      'const original=String.prototype.trim;',
      'const instance:string[]=[]; instance.reverse=proto.reverse;',
      'class Local { run(){} }',
      'Local.prototype.run=()=>{};',
      'function Child(){} Child.prototype=Object.create(Local.prototype);',
      'const item=Object.create(null);',
      'function local(Array:{prototype:{count:number}}){ Array.prototype.count++; }',
      'function mimic(T: ArrayConstructor) { T.prototype.reverse=T.prototype.reverse; }',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) =>
    result.hints.filter((item) => item.rule === rule).map((item) => item.line);
  assert.deepEqual(lines('builtin-prototype-write'), [2, 3]);
  assert.deepEqual(lines('prototype-inheritance'), [8]);
});

test('v11 脚本全局绑定、模块局部及装饰器使用点分别定位', (t) => {
  const { run } = projectFixture(t, {
    'global.ts': 'const externalCount=1;\nfunction start(){}\ndeclare function ambient():void;',
    'module.ts':
      'export const count=1;\nfunction start(){}\nfunction tag(target: object){}\n@tag class Example {}',
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) =>
    result.hints
      .filter((item) => item.rule === rule)
      .map((item) => [item.file.split('/').pop(), item.line]);
  assert.deepEqual(lines('script-binding'), [
    ['global.ts', 1],
    ['global.ts', 2],
  ]);
  assert.deepEqual(lines('decorator-use'), [['module.ts', 4]]);
});

test('v12 同一数组遍历变长写入区分局部同名、异步闭包和独立容器', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export const source=[1,2]; const copy: number[]=[];',
      'const alias=source;',
      'for(const item of source) {',
      '  alias.push(item);',
      '  source.length=0;',
      '  copy.push(item);',
      '  { const source:number[]=[]; source.unshift(item); }',
      '  const later=()=>source.pop();',
      '}',
      'source.forEach(item=>{ source.splice(0,1); copy.push(item); });',
      'function fake(items:{forEach:(fn:()=>void)=>void; pop:()=>number}){ items.forEach(()=>items.pop()); }',
      'for(const value of source) { copy.push(value*2); }',
      'for(const value of source) { if(value) break; copy.push(value); }',
      'for(const value of source) { source.push(value); }',
      'for(const value of source) { copy.push(value); }',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) =>
    result.hints.filter((item) => item.rule === rule).map((item) => item.line);
  assert.deepEqual(lines('iteration-resize'), [4, 5, 10, 14]);
  assert.deepEqual(lines('array-map-loop'), [12]);
});

test('v12 连续下标与动态字典键核对类型、固定位置、间隔和空原型', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export function read(items: number[],key: string) {',
      ' const x=items[0];',
      ' const y=items[1];',
      ' const z=items[3];',
      ' items.reverse();',
      ' const w=items[4];',
      ' const record:Record<string,number>={};',
      ' record[key]=x;',
      ' const value=record[key];',
      ' const literal=record["default"];',
      ' const safe:Record<string,number>=Object.create(null);',
      ' safe[key]=y;',
      ' const map=new Map<string,number>(); map.get(key);',
      ' return value;',
      '}',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) =>
    result.hints.filter((item) => item.rule === rule).map((item) => item.line);
  assert.deepEqual(lines('array-index-pair'), [3]);
  assert.deepEqual(lines('dictionary-index'), [8, 9]);
});

test('v12 对象构造后直接新增字段定位首次写入，保留原键、动态索引和中间调用', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export function create() {',
      ' const result:{name:string; id?:number; label?:string}={name:"one"};',
      ' result.id=1;',
      ' result.name="two";',
      ' const copy={...result};',
      ' copy.label="three";',
      ' console.log(result);',
      ' result.label="done";',
      ' return result;',
      '}',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints.filter((item) => item.rule === 'incremental-property').map((item) => item.line),
    [3],
  );
});

test('v12 可重绑别名、异步遍历回调、同一个输出接收者和自定义原型保守保留', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export const source=[1,2];',
      'let alias=source; alias=[];',
      'for(const item of source) {alias.push(item);}',
      'source.forEach(async value=>{await Promise.resolve();source.push(value);});',
      'const same=source;',
      'for(const item of source) {same.push(item*2);}',
      'export function get(key: string){',
      ' const data: Record<string, number|null>={__proto__:null};',
      ' return data[key];',
      '}',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const lines = (rule) =>
    result.hints.filter((item) => item.rule === rule).map((item) => item.line);
  assert.deepEqual(lines('iteration-resize'), [6]);
  assert.deepEqual(lines('array-map-loop'), []);
  assert.deepEqual(lines('dictionary-index'), []);
});

test('v13 显式 any、别名与推断出的宽泛值按绑定分别记录，未知值和收窄结果保留', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export type Dynamic = any;',
      'const value=JSON.parse("{}");',
      'const text: unknown=JSON.parse("{}");',
      'const known=typeof text==="string"?text:"";',
      'function read(input: Dynamic) {return input;}',
      'function fallback(data: any){ return data; }',
      'function echo<T>(data: T){ return data; }',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  const hits = (rule) =>
    result.hints.filter((item) => item.rule === rule).map((item) => [item.line, item.detail]);
  assert.deepEqual(hits('any-keyword'), [
    [1, ''],
    [6, ''],
  ]);
  assert.deepEqual(hits('any-binding'), [
    [2, 'inferred'],
    [5, 'annotated'],
  ]);
});

test('v13 映射类型与标准工具的直接同形写法，保留键变换、值变换和混用修饰符', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export type Maybe<T> = {[K in keyof T]?: T[K]};',
      'type Must<T> = {[K in keyof T]-?: T[K]};',
      'type Frozen<T> = {readonly [K in keyof T]: T[K]};',
      'type Mixed<T> = {readonly [K in keyof T]?: T[K]};',
      'type Renamed<T> = {[K in keyof T as K]?: T[K]};',
      'type BooleanMap<T> = {[K in keyof T]?: boolean};',
      'type Combined<T> = {[K in keyof T]?: T[keyof T]};',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints
      .filter((item) => item.rule === 'utility-equivalent')
      .map((item) => [item.line, item.detail]),
    [
      [1, 'Partial'],
      [2, 'Required'],
      [3, 'Readonly'],
    ],
  );
});

test('v13 脱离接收者的实例方法只追踪实际 this，排除箭头属性、重绑和内部独立方法', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'class Session { value=1; read(){return this.value;} plain(){return 1;} bound=()=>this.value;',
      ' nested(){return {inner(){return this;}};} capture(){return ()=>this.value;} }',
      'export const session=new Session();',
      'const run=session.read;',
      'const fixed=session.read.bind(session);',
      'const getter=session.bound;',
      'const inner=session.nested;',
      'const simple=session.plain;',
      'const captured=session.capture;',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints.filter((item) => item.rule === 'detached-method').map((item) => item.line),
    [4, 9],
  );
});

test('v13 局部常量到首次读取的距离保留紧邻读取、闭包、分支和有副作用的初值', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export function read(ok: boolean){',
      ' const delayed=3;',
      ' const next=4;',
      ' const copied=next;',
      ' const state=Date.now();',
      ' const captured=2;',
      ' const flag=1;',
      ' const fn=()=>captured;',
      ' if(ok) return flag;',
      ' return delayed+copied+state+fn();',
      '}',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints
      .filter((item) => item.rule === 'first-read-gap')
      .map((item) => [item.line, item.detail]),
    [[2, '7']],
  );
});

test('v13 类型查询不算实际读取，简写属性引用按值绑定追踪并保留同名局部', (t) => {
  const { run } = projectFixture(t, {
    'main.ts': [
      'export function info(){',
      ' const heading="A";',
      ' type Header=typeof heading;',
      ' const make=()=>{const heading="B";return heading;};',
      ' return {heading,make};',
      '}',
    ].join('\n'),
  });
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  assert.deepEqual(
    result.hints
      .filter((item) => item.rule === 'first-read-gap')
      .map((item) => [item.line, item.detail]),
    [[2, '1']],
  );
});

registerLifecycleCases(projectFixture);
registerEffectCases(projectFixture);

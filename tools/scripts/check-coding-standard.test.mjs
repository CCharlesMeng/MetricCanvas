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
    'tools/scripts/coding-standard-syntax.mjs',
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
  mkdirSync(join(cwd, 'tools/scripts'), { recursive: true });
  copyFileSync(SCRIPT, script);
  const syntax = 'tools/scripts/coding-standard-syntax.mjs';
  copyFileSync(join(ROOT, syntax), join(cwd, syntax));
  const a = join(cwd, 'a.ts');
  const b = join(cwd, 'b.ts');
  const c = join(cwd, 'c.ts');
  writeFileSync(a, 'var a = 1;');
  writeFileSync(b, 'let a = 1;');
  assert.equal(run().status, 2);
  git('add', 'a.ts', 'b.ts', syntax, 'tools/scripts/check-coding-standard.mjs');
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

/** 由 check-coding-standard.test.mjs 统一驱动，所有夹具使用真实项目入口。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { categoryOf, parseArgs, RULESET_VERSION } from '../check-coding-standard.mjs';
import { reviewProject } from './project.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../check-coding-standard.mjs', import.meta.url));

export function projectFixture(t, sources) {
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

export function registerProjectBasics() {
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
}

export function registerProjectIsolation() {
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
}

const lifecycleCases = [
  {
    name: '事件配对核对目标、回调和捕获标志，保留一次性订阅与取消信号',
    rule: 'listener-review',
    source: [
      'export function render(a:HTMLElement,b:HTMLElement,signal:AbortSignal){',
      ' const handle=()=>{};',
      ' a.addEventListener("click",handle);',
      ' a.addEventListener("click",handle,true);',
      ' b.addEventListener("click",handle);',
      ' a.addEventListener("load",()=>{});',
      ' b.addEventListener("load",handle,{once:true});',
      ' b.addEventListener("input",handle,{signal});',
      ' return ()=>a.removeEventListener("click",handle);',
      '}',
      'function local(obj:{addEventListener:(event:string,handler:()=>void)=>void}) {obj.addEventListener("load",()=>{});}',
    ],
    expected: [
      [4, 'capture'],
      [5, 'bubble'],
      [6, 'inline'],
    ],
  },
  {
    name: '重复计时器核实句柄符号，区分一次触发、返回句柄与同名值',
    rule: 'interval-review',
    source: [
      'export function load(){',
      ' const handle=setInterval(()=>{},1000);',
      ' const unpaired=window.setInterval(()=>{},1000);',
      ' setInterval(()=>{},1000);',
      ' setTimeout(()=>{},1000);',
      ' function other(unpaired:number){clearInterval(unpaired);}',
      ' return ()=>clearInterval(handle);',
      '}',
      'function create(){return setInterval(()=>{},500);}',
      'function mock(setInterval:()=>number){setInterval();}',
    ],
    expected: [
      [3, 'binding'],
      [4, 'discarded'],
    ],
  },
  {
    name: '循环内替换节点只标记标准 DOM 方法并保留内部函数',
    rule: 'loop-dom-replace',
    source: [
      'export function show(parent:HTMLElement,items: Node[]){',
      ' for(const item of items){',
      '  parent.replaceChildren(item);',
      '  const later=()=>parent.replaceChildren(item);',
      '  const fake={replaceChildren(entry:Node){}}; fake.replaceChildren(item);',
      ' }',
      ' parent.replaceChildren(...items);',
      '}',
    ],
    expected: [[3, 'replaceChildren']],
  },
  {
    name: '动态脚本按标准元素类型定位，区分图片、普通对象和读取',
    rule: 'script-source',
    source: [
      'export function load(src:string){',
      ' const script=document.createElement("script");',
      ' script.src=src;',
      ' const value=script.src;',
      ' const image=document.createElement("img"); image.src=src;',
      ' const mock={src:""}; mock.src=src;',
      '}',
    ],
    expected: [[3, '']],
  },
];

function registerLifecycleCases() {
  for (const { name, rule, source, expected } of lifecycleCases) {
    test(`v14 ${name}`, (t) => {
      const { run } = projectFixture(t, { 'main.ts': source.join('\n') });
      const { status, unresolved, hints } = run();
      assert.equal(status, 0, JSON.stringify(unresolved));
      assert.deepEqual(
        hints.filter((r) => r.rule === rule).map((r) => [r.line, r.detail]),
        expected,
      );
    });
  }
}

function registerCompatibilityCases() {
  test('v17 P.01 limits glossary candidates to plain local declarations and keeps protocol keys', (t) => {
    const result = projectFixture(t, {
      'main.ts': [
        'const dataQuestions = ["common"];',
        'export function related(input: { contentSources: number }) {',
        '  const dataQuestions = ["local"];',
        '  let contentSources = 1;',
        '  const dataQuestionsCount = dataQuestions.length;',
        '  return { contentSources: input.contentSources, count: dataQuestionsCount };',
        '}',
        'function alias(input: {contentSources: number}) { const contentSources = input.contentSources; }',
        'function extracted(input: {dataQuestions: string[]}) { const { dataQuestions } = input; }',
      ].join('\n'),
      'legacy.test.ts': 'function fixture(){ const dataQuestions = [1]; }',
    }).run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(
      result.hints
        .filter((r) => r.rule === 'related-data-name')
        .map((r) => [r.line, r.col, r.level]),
      [
        [3, 9, 'hint'],
        [4, 7, 'hint'],
      ],
    );
  });

  test('v17 P.19 compares actual library declaration years with the configured target', (t) => {
    const { run, write } = projectFixture(t, {
      'main.ts': [
        'export const values = [1,2];',
        'values.toSorted();',
        'values.at(0);',
        'const fake = { toSorted(){ return [1]; } };',
        'fake.toSorted();',
        'values.map(x => x);',
      ].join('\n'),
    });
    function inspect(target) {
      write(
        'tsconfig.json',
        JSON.stringify({
          extends: './base.json',
          compilerOptions: { target, lib: ['ES2023', 'DOM'] },
          include: ['*.ts'],
        }),
      );
      const result = run();
      assert.equal(result.status, 0, JSON.stringify(result.unresolved));
      return result.hints
        .filter((r) => r.rule === 'library-target')
        .map((r) => [r.line, r.col, r.detail, r.level]);
    }
    assert.deepEqual(inspect('ES2022'), [[2, 8, 'ES2023/ES2022', 'hint']]);
    assert.deepEqual(inspect('ES2023'), []);
    assert.deepEqual(inspect('ESNext'), []);
  });

  test('v17 G.CORS.01 distinguishes Window from ports, workers, custom methods and options overrides', (t) => {
    const result = projectFixture(t, {
      'main.ts': [
        'export function run(target: Window, port: MessagePort, worker: Worker, origin: string) {',
        '  target.postMessage(null, "*");',
        '  window.postMessage(null, { targetOrigin: "*" });',
        '  target.postMessage(null, origin);',
        '  target.postMessage(null, { targetOrigin: origin });',
        '  worker.postMessage("*");',
        '  port.postMessage("*");',
        '  const mock = { postMessage(message: unknown, target: string) {} };',
        '  mock.postMessage(null, "*");',
        '  const options: WindowPostMessageOptions = { targetOrigin: origin };',
        '  window.postMessage(null, { targetOrigin: "*", ...options });',
        '}',
      ].join('\n'),
    }).run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(
      result.hints
        .filter((r) => r.rule === 'window-target')
        .map((r) => [r.line, r.col, r.detail, r.level]),
      [
        [2, 28, 'argument', 'hint'],
        [3, 44, 'options', 'hint'],
      ],
    );
  });
}

function registerBuildCases() {
  test('v25 引擎构建仅隔离同源生成副本及其依赖，未决项目不放行', (t) => {
    const { config } = projectFixture(t, {});
    const root = dirname(config);
    const project = 'packages/engine/tsconfig.build.json';
    const input = 'packages/engine/.svelte-kit/package-input/';
    const module = 'runtime-ui/src/report-export/report-pdf-capture.ts';
    const original = `packages/engine/${module}`;
    const staged = input + module;
    const generated = new Set([original]);
    const text = '// @ts-' + 'nocheck\nexport const capture = 1;';
    const put = (path, value) => {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, value);
    };
    const settings = JSON.stringify({
      extends: '../../base.json',
      include: ['.svelte-kit/package-input/**/*'],
    });
    put(project, settings);
    put(original, text);
    put(staged, text);
    put(
      `${input}consumer.ts`,
      "export { capture } from './runtime-ui/src/report-export/report-pdf-capture';",
    );
    put(`${input}safe.ts`, 'export function stable() { return true; }');
    const run = (file = project, registry = generated) =>
      reviewProject(root, file, RULESET_VERSION, categoryOf, registry);
    const result = run();
    assert.equal(result.state, 'partial-ts');
    assert.deepEqual(result.unresolved, [
      { file: staged, code: 'disabled-file', reason: 'generated-source' },
    ]);
    assert.deepEqual(result.roots, [`${input}safe.ts`]);
    assert.deepEqual(result.excludedRoots.sort(), [`${input}consumer.ts`, staged]);
    assert.deepEqual(
      result.hints.map((row) => row.rule),
      ['exported-return-type'],
    );

    const blocked = (review) => {
      assert.equal(review.state, 'unresolved');
      assert.deepEqual(review.roots, []);
      assert.deepEqual(review.hints, []);
    };
    blocked(run(project, new Set()));
    put('packages/engine/tsconfig.json', settings);
    blocked(run('packages/engine/tsconfig.json'));
    put(staged, `${text}\n`);
    blocked(run());
    put(staged, text);
    rmSync(join(root, original));
    blocked(run());
    put(original, text);
    rmSync(join(root, staged));
    symlinkSync(join(root, original), join(root, staged));
    blocked(run());
  });
}

function registerSymbolCases() {
  test('v28 G.DCL.07 locates function and class value shadowing without counting signatures or type names', (t) => {
    const result = projectFixture(t, {
      'lib.ts': 'export const load = 1; export type Entry = { value: number };',
      'main.ts': [
        "import { load, type Entry } from './lib';",
        'const Item = 2;',
        'export function outer() {',
        '  function load(x: number): number;',
        '  function load(x: number) { return x; }',
        '  class Item {}',
        '  class Entry {}',
        '  function own() { return 1; }',
        '  return [load, Item, Entry, own];',
        '}',
      ].join('\n'),
    }).run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(
      result.hints.filter((r) => r.rule === 'binding-shadow').map((r) => [r.line, r.col]),
      [
        [5, 12],
        [6, 9],
      ],
    );
  });

  test('v28 G.TYP.02 requires standard NaN identity across aliases and matching property symbols', (t) => {
    const result = projectFixture(t, {
      'lib.ts': 'export const missing = Number.NaN;',
      'main.ts': [
        "import { missing } from './lib';",
        'const invalid = missing;',
        'export function test(a: { n:number }, b: { n:number }) {',
        '  const alias = NaN;',
        '  const one = a.n === invalid;',
        '  const two = alias !== 1;',
        '  const three = a.n === a.n;',
        '  const four = a.n === b.n;',
        '  const getter = { get n() { return 1; } };',
        '  return getter.n === getter.n;',
        '}',
        'export function shadow(NaN:number, Number: { NaN: number }) {',
        '  const alias = Number.NaN; return alias === 1 || NaN === 1;',
        '}',
      ].join('\n'),
    }).run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(
      result.hints.filter((r) => r.rule === 'nan-alias').map((r) => [r.line, r.col]),
      [
        [5, 23],
        [6, 15],
      ],
    );
    assert.deepEqual(
      result.hints.filter((r) => r.rule === 'property-self-comparison').map((r) => [r.line, r.col]),
      [[7, 21]],
    );
  });

  test('v28 G.OBJ.05 distinguishes library methods through computed calls and aliases from safe borrowing', (t) => {
    const result = projectFixture(t, {
      'main.ts': [
        'const row = { n: 1 };',
        "const key = 'hasOwnProperty';",
        "row[key]('n');",
        'const own = row.hasOwnProperty;',
        "own('n');",
        "own.call(row,'n');",
        "Object.hasOwn(row,'n');",
        'const other = { hasOwnProperty(k:string) { return k.length === 1; } };',
        "other[key]('n');",
        'const fake: typeof own = other.hasOwnProperty;',
        "fake('n');",
        "row.hasOwnProperty('n');",
      ].join('\n'),
    }).run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(
      result.hints
        .filter((r) => r.rule === 'indirect-prototype-call')
        .map((r) => [r.line, r.col, r.detail]),
      [
        [3, 1, 'hasOwnProperty'],
        [5, 1, 'hasOwnProperty'],
      ],
    );
  });
}

function registerProjectInventoryCases() {
  test('v29 G.PRJ.01 project roots reject invalid bytes even inside a comment', (t) => {
    const { run, write } = projectFixture(t, {
      'main.ts': 'export function stable() { return 1; }',
    });
    write('bad.ts', Buffer.from([47, 47, 32, 255]));
    const failed = run();
    assert.equal(failed.status, 2);
    assert.equal(failed.state, 'unresolved');
    assert.ok(
      failed.unresolved.some((row) => row.code === 'invalid-utf8' && row.file.endsWith('/bad.ts')),
    );
    assert.deepEqual(failed.hints, []);
    write('bad.ts', '\uFEFF// 中文\nexport const s = "�";');
    assert.equal(run().status, 0);
  });

  test('v29 G.CMT.02-TS reports unused directives without accepting the project', (t) => {
    const result = projectFixture(t, {
      'main.ts': ['// @ts-' + 'expect-error: example', 'export const value = 1;'].join('\n'),
    }).run();
    assert.equal(result.status, 2);
    assert.equal(result.state, 'unresolved');
    assert.deepEqual(
      result.unresolved.map((r) => [r.code, r.line, r.col, r.reason]),
      [[2578, 1, 1, 'unused-expect-error']],
    );
    assert.deepEqual(result.hints, []);
  });
}

export function registerProjectCases() {
  registerLifecycleCases();
  registerCompatibilityCases();
  registerBuildCases();
  registerSymbolCases();
  registerProjectInventoryCases();
  registerComponentCases();
}

function registerComponentCases() {
  test('v32 组件模块、实例及模板共享绑定并回指原行列，不计合成实现', (t) => {
    const { run, write } = projectFixture(t, {
      'Child.svelte': [
        '<script module lang="ts">',
        'export const helper = (n: number) => ++n;',
        '</script>',
        '<script lang="ts">',
        'let { value }: { value: number } = $props();',
        'let initial = 1;',
        '</script>',
        '<button onclick={() => helper(initial)}>{Number(value)}</button>',
      ].join('\r\n'),
      'main.ts': 'export { default as Child } from "./Child.svelte";',
    });
    const result = run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    const [main, child] = result.roots;
    assert.equal(result.files, 2);
    assert.ok(child.endsWith('/Child.svelte'));
    assert.deepEqual(result.components, [
      {
        file: child,
        module: true,
        instance: true,
        template: true,
        language: 'ts',
      },
    ]);
    assert.deepEqual(result.componentImports, [{ file: main, target: child }]);
    assert.deepEqual(result.returns, { explicit: 0, contextual: 0, overload: 0, inferred: 2 });
    assert.ok(result.hints.every((row) => row.file === child));
    for (const [rule, part, line, col] of [
      ['parameter-write', 'module', 2, 40],
      ['prefer-const', 'instance', 6, 5],
      ['numeric-conversion', 'template', 8, 42],
    ]) {
      assert.ok(
        result.hints.some(
          (row) => row.rule === rule && row.part === part && row.line === line && row.col === col,
        ),
      );
    }
    write('main.ts', 'import { helper } from "./Child.svelte"; helper("wrong");');
    const bad = run();
    assert.equal(bad.status, 2);
    assert.ok(bad.unresolved.some((row) => row.file === main && row.code === 2345));
    assert.deepEqual(bad.roots, []);
  });

  test('v32 模板参数、脚本类型、语法、禁用检查和缺组件均不可由通配声明放行', (t) => {
    const { run, write } = projectFixture(t, {
      'Child.svelte':
        '<script lang="ts">let { value }: {value: number} = $props();</script>{value}',
    });
    const prefix = '<script lang="ts">import Child from "./Child.svelte";</script>\n';
    for (const [source, code] of [
      [`${prefix}<Child value="bad"/>`, 2322],
      [`${prefix}<p>{missingName}</p>`, 2304],
      ['<script lang="ts">const x: number = "bad";</script>', 2322],
      ['<script module lang="ts">const x: number = "bad";</script>', 2322],
      [`${prefix}{#if}`, 'component-transform'],
      ['<script lang="ts">// @ts-' + 'nocheck\nlet x = 0;</script>', 'disabled-file'],
      [prefix.replace('Child.svelte', 'Missing.svelte'), 'component-import'],
    ]) {
      write('View.svelte', source);
      const result = run();
      assert.equal(result.status, 2);
      assert.deepEqual(result.hints, []);
      const row = result.unresolved.find((item) => item.code === code);
      assert.ok(row?.file.endsWith('/View.svelte'), JSON.stringify(result.unresolved));
      if (code === 2304) {
        assert.deepEqual([row.line, row.col], [2, 5]);
      }
    }
  });

  test('v32 保留 contentRect 类型检查及手写断言，检查已启用 checkJs 的组件', (t) => {
    const { run, write } = projectFixture(t, {
      'main.ts': 'export { default as View } from "./View.svelte";',
    });
    const binding = (type) => {
      write(
        'View.svelte',
        `<script lang="ts">let box = $state<${type}>()</script>\n<div bind:contentRect={box}></div>`,
      );
      return run();
    };
    assert.equal(binding('DOMRectReadOnly').status, 0);
    assert.ok(binding('number').unresolved.some((row) => row.line === 2 && row.code === 2322));
    write('View.svelte', '<script lang="ts">const box = null as DOMRectReadOnly;</script>');
    assert.ok(run().unresolved.some((row) => row.code === 2352));
    write(
      'tsconfig.json',
      JSON.stringify({
        extends: './base.json',
        compilerOptions: { allowJs: true, checkJs: true, noEmit: true },
        include: ['*.ts', '*.svelte'],
      }),
    );
    write('View.svelte', '<script>let n=1;</script><span>{n.toFixed()}</span>');
    assert.equal(run().status, 0);
    write('View.svelte', '<script>let n=1;</script><span>{n.toUpperCase()}</span>');
    assert.ok(run().unresolved.some((row) => row.code === 2339 && row.col === 35));
  });

  test('v32 项目单列声明导入，区分普通 .svelte.ts 模块和间接组件，并核实资源存在', (t) => {
    const { run, write } = projectFixture(t, {
      'store.svelte.ts': 'export const input = 2;',
      'main.ts': 'import { input } from "./store.svelte"; export const value = input;',
      'icons.d.ts': 'declare module "*.svg?inline" { const url: string; export default url; }',
      'Widget.svelte': '<script lang="ts">let { n }: { n: number } = $props();</script>{n}',
      'View.svelte': [
        '<script lang="ts">',
        'import Widget from "./Widget.svelte";',
        'import icon from "./asset.svg?inline";',
        '</script>',
        '<Widget n={icon.length}/>',
      ].join('\n'),
    });
    write(
      'tsconfig.json',
      JSON.stringify({
        extends: './base.json',
        files: ['main.ts', 'View.svelte', 'icons.d.ts'],
      }),
    );
    assert.ok(run().unresolved.some((row) => row.code === 'missing-asset'));
    write('asset.svg', '<svg/>');
    const result = run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(result.declarationImports, []);
    assert.equal(result.components.length, 1);
    assert.equal(result.componentImports.length, 1);
    assert.ok(result.componentImports[0].target.endsWith('/Widget.svelte'));
    write(
      'icons.d.ts',
      'declare module "*.svelte" { const fallback: unknown; export default fallback; }',
    );
    write('main.ts', 'export { default as Widget } from "./Widget.svelte";');
    write(
      'tsconfig.json',
      JSON.stringify({ extends: './base.json', files: ['main.ts', 'icons.d.ts'] }),
    );
    const declarations = run();
    assert.equal(declarations.status, 0);
    assert.deepEqual(declarations.componentImports, []);
    assert.equal(declarations.declarationImports[0].specifier, './Widget.svelte');
  });

  test('v32 真实生成捕获包只提供经核验的声明，消费端仍须满足完整签名', (t) => {
    const module = '../../packages/engine/runtime-ui/src/report-export/report-pdf-capture';
    const signature = `import { prepareReportCapture } from "${module}";\n`;
    const { run, write } = projectFixture(t, {
      'main.ts': `${signature}export const capture = prepareReportCapture;`,
    });
    const result = run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    const file = `${module.slice(6)}.ts`;
    assert.deepEqual(result.generatedContext, [{ file, source: file, unchecked: 'bundled-js' }]);
    assert.equal(result.files, 1);
    write('main.ts', `${signature}prepareReportCapture();`);
    const failed = run();
    assert.equal(failed.status, 2);
    assert.ok(failed.unresolved.some((row) => row.file.endsWith('/main.ts') && row.code === 2554));
  });

  test('v33 无问号显式 undefined 可选形参及多分支 return this 检视', (t) => {
    const { run } = projectFixture(t, {
      'main.ts': [
        'export function check(width: number | undefined): boolean { return width !== undefined; }',
        'export function ok(width?: number): boolean { return width !== undefined; }',
        'export class Node {',
        '  parent: Node | null = null;',
        '  closest(flag: boolean): Node | null {',
        '    if (flag) { return this; }',
        '    return this.parent;',
        '  }',
        '  closestOk(flag: boolean): this | null {',
        '    if (flag) { return this; }',
        '    return null;',
        '  }',
        '}',
      ].join('\n'),
    });
    const result = run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(
      result.hints
        .filter((r) => r.rule === 'optional-undefined')
        .map((r) => [r.line, r.detail]),
      [[1, 'missing-question']],
    );
    assert.deepEqual(
      result.hints.filter((r) => r.rule === 'return-this').map((r) => r.line),
      [5],
    );
  });
}

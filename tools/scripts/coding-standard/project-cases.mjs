/** 由 check-coding-standard.test.mjs 统一驱动，所有夹具使用真实项目入口。 */
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { categoryOf, RULESET_VERSION } from '../check-coding-standard.mjs';
import { reviewProject } from './project.mjs';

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

function registerLifecycleCases(projectFixture) {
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

function registerCompatibilityCases(projectFixture) {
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

function registerBuildCases(projectFixture) {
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

function registerSymbolCases(projectFixture) {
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

function registerProjectInventoryCases(projectFixture) {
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

export function registerProjectCases(projectFixture) {
  registerLifecycleCases(projectFixture);
  registerCompatibilityCases(projectFixture);
  registerBuildCases(projectFixture);
  registerSymbolCases(projectFixture);
  registerProjectInventoryCases(projectFixture);
}

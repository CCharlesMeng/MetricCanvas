/** 由 check-coding-standard.test.mjs 统一驱动，所有夹具使用真实项目入口。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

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

export function registerProjectCases(projectFixture) {
  registerLifecycleCases(projectFixture);
  registerCompatibilityCases(projectFixture);
}

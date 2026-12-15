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

export function registerLifecycleCases(projectFixture) {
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

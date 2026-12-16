import assert from 'node:assert/strict';
import { test } from 'node:test';

export function registerEffectCases(projectFixture) {
  test('v16 P.03 groups distinct captured writes by function and symbol', (t) => {
    const { run } = projectFixture(t, {
      'main.ts': [
        'let count = 0, status = 0;',
        'export function update() {',
        '  count++;',
        '  count += 1;',
        '  status = count;',
        '}',
        'export function onlyOne(count: number) { count++; status++; }',
        'export function nested() { count++; return () => status++; }',
        'export function local() { let x=1, y=2; x++; y++; }',
        'export function capture(input: number) {',
        '  let value = 0;',
        '  return () => { input++; value++; };',
        '}',
        'declare let outside: number;',
        'function ambient() { outside++; count++; }',
        'const pair = { count, status };',
        'export function property() { pair.count++; status++; }',
      ].join('\n'),
    });
    const result = run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(
      result.hints
        .filter((r) => r.rule === 'nonlocal-writes')
        .map((r) => [r.line, r.col, r.detail, r.level]),
      [
        [3, 3, '2', 'hint'],
        [12, 18, '2', 'hint'],
      ],
    );
  });

  test('v16 P.04 pairs branches with resolved fetch and DOM changes in the same implementation', (t) => {
    const { run } = projectFixture(t, {
      'main.ts': [
        'const send = globalThis.fetch;',
        'export function render(root: HTMLElement, active: boolean) {',
        '  send("/a");',
        '  if (active) root.replaceChildren();',
        '}',
        'export function change(root: Element, flag: boolean) {',
        '  window.fetch("/b");',
        '  flag ? root.append("a") : root.append("b");',
        '}',
        'function nested(root: Element) { if(root) fetch("/c"); return () => root.append("c"); }',
        'function local(fetch: () => void, root: Element) { if(root) fetch(); root.append("d"); }',
        'function plain(root: Element) { fetch("/e"); root.append("e"); }',
        'function custom(root: { append(): void }) { if(root) fetch("/f"); root.append(); }',
        'function other(q: URLSearchParams) { if(q) fetch("/g"); q.append("k","v"); }',
        'function onlyView(root: Element) { if(root) root.append("h"); }',
        'function onlyFetch() { if(true) fetch("/i"); }',
        'function defaults(root: Element, x = fetch("/j")) { if(root) root.append("j"); }',
        'function swap(root: Element) { fetch("/k"); root.append("k"); return (active: boolean) => active ? 1 : 0; }',
      ].join('\n'),
    });
    const result = run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(
      result.hints
        .filter((r) => r.rule === 'fetch-dom-branch')
        .map((r) => [r.line, r.col, r.level]),
      [
        [3, 3, 'hint'],
        [7, 3, 'hint'],
      ],
    );
  });
}

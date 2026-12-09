import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateI18nRatchet, findCjkLiteralLines } from './check-i18n-literals.mjs';

test('findCjkLiteralLines ignores comments, styles, and diagnostic logs while catching UI literals', () => {
  const source = `
    <script lang="ts">
      // 中文单行注释
      /* 中文块注释 */
      debugWarn('[MetricCanvas][TEST] 调试信息');
      const label = '请选择';
    </script>
    <!-- 模板注释 -->
    <button>确定</button>
    <style>
      .x { font-family: 微软雅黑, sans-serif; }
    </style>
  `;
  const hits = findCjkLiteralLines(source);
  assert.equal(hits.length, 2);
  assert.match(hits[0].text, /请选择/);
  assert.match(hits[1].text, /确定/);
});

test('evaluateI18nRatchet rejects new or increased files and allows reductions', () => {
  const ledger = { 'a.svelte': 3, 'b.svelte': 2 };
  const ok = evaluateI18nRatchet({ 'a.svelte': 2 }, ledger);
  assert.equal(ok.ok, true);
  assert.equal(ok.improved.length, 2);

  const failNew = evaluateI18nRatchet({ 'a.svelte': 3, 'c.svelte': 1 }, ledger);
  assert.equal(failNew.ok, false);
  assert.equal(failNew.violations[0].file, 'c.svelte');

  const failGrow = evaluateI18nRatchet({ 'a.svelte': 4 }, ledger);
  assert.equal(failGrow.ok, false);
  assert.equal(failGrow.violations[0].file, 'a.svelte');
});

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { auditPagesInventory, formatAuditSummary } from './audit-test-health.mjs';

describe('auditPagesInventory', () => {
  it('counts temporary, deprecated root keys, and old schema versions accurately', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mc-test-health-'));
    try {
      mkdirSync(join(dir, 'pages/temporary'), { recursive: true });
      mkdirSync(join(dir, 'pages/capabilities/table'), { recursive: true });
      writeFileSync(
        join(dir, 'pages/temporary/a.json'),
        JSON.stringify({ id: 'a', schemaVersion: '6.80', iocHeader: {} }),
      );
      writeFileSync(
        join(dir, 'pages/capabilities/table/b.json'),
        JSON.stringify({ id: 'b', schemaVersion: '6.143' }),
      );
      const result = auditPagesInventory(dir);
      assert.deepEqual(result, { total: 2, temporary: 1, deprecatedRootKeys: 1, minorLt100: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('formats a concise audit summary', () => {
    const text = formatAuditSummary({
      snapshot: {
        vitestFiles: 10,
        playwrightFiles: 2,
        legacyBrowserMjs: 1,
        pagesJsonTotal: 5,
        pagesTemporary: 0,
        pagesDeprecatedRootKeys: 0,
      },
      pages: { total: 5, temporary: 0, deprecatedRootKeys: 0, minorLt100: 0 },
      staticSummary: { waitForTimeoutCount: 0, browserSetTimeoutCount: 0, violations: 0 },
      hotspots: [
        {
          name: 'packages/embed',
          srcCount: 5,
          vitestCount: 3,
          playwrightCount: 78,
          legacyMjsCount: 0,
          ratio: 16.2,
        },
      ],
    });
    assert.match(text, /Vitest: 10 \| Playwright: 2 \| Legacy \.mjs: 1/);
    assert.match(text, /packages\/embed/);
  });
});

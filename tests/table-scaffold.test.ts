import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  scaffoldTablePage,
  type TableScaffoldKind,
} from '../metriccanvas-authoring/core/page/table-scaffold';
import { parsePage } from '../packages/page/src/index';
import { lintPageTables } from '../packages/page/src/lint/table-linter';

const repoRoot = resolve(import.meta.dirname, '..');
const authoringSchema: typeof import('../contracts/metriccanvas/page/schema.authoring.json') =
  JSON.parse(
    readFileSync(resolve(repoRoot, 'contracts/metriccanvas/page/schema.authoring.json'), 'utf8'),
  );
const validateAuthoring = new Ajv({ allErrors: true, strict: false }).compile(authoringSchema);

describe('deterministic table.scaffold builder (Phase 2)', (): void => {
  const kinds: TableScaffoldKind[] = [
    'multi-metric-paged-join',
    'multi-metric-record-join',
    'multi-object-paged-union',
    'pinned-summary',
  ];

  for (const kind of kinds) {
    it(`generates a valid 6.143 canonical page with zero linter warnings for ${kind}`, (): void => {
      const doc = scaffoldTablePage({
        kind,
        pageId: `scaffold-${kind}`,
        title: `脚手架测试：${kind}`,
      });

      const parsed = parsePage(doc);
      expect(parsed.ok, JSON.stringify(parsed.errors)).toBe(true);
      expect(validateAuthoring(doc), JSON.stringify(validateAuthoring.errors)).toBe(true);

      const lint = lintPageTables(doc);
      expect(lint.warnings).toEqual([]);
      expect(lint.ok).toBe(true);
    });
  }

  it('prevents non-page-selecting supplement columns from becoming sortable in records mode', (): void => {
    const doc = scaffoldTablePage({
      kind: 'multi-metric-record-join',
      pageId: 'scaffold-records-safe',
      title: '记录模式安全排序',
      columns: [
        {
          field: 'approve-time',
          title: '审批时间',
          queryField: '审批时间',
          sortable: true,
          member: 'main',
        },
        {
          field: 'owner',
          title: '责任人',
          queryField: '责任人',
          sortable: true,
          member: 'supplement',
        },
      ],
    });
    expect(parsePage(doc).ok).toBe(true);
    expect(lintPageTables(doc).warnings).toEqual([]);
  });
});

/**
 * Cross-node semantic lint orchestrator: dispatches dataSource, page-layout,
 * and per-component rules over the shared `PageLintIndex` in deterministic order.
 */
import {
  lintBarOrLineChart,
  lintCategoryBreakdown,
  lintMapChart,
  lintPieChart,
  lintPlainSectionBareCharts,
} from './component-diagnostics/chart-rules';
import {
  lintAiSummary,
  lintMetricCard,
  lintRankingDetailCard,
  lintTabContainer,
} from './component-diagnostics/component-rules';
import { lintDataSourceRules } from './data-source-rules';
import { lintComponentVisibility, lintFilterGroup, lintIocHeader } from './component-diagnostics/filter-rules';
import {
  asString,
  createPageLintIndex,
  isRecord,
  type IndexedComponent,
  type JsonObject,
  type PageLintIndex,
  type TableLintFinding,
} from './page-lint-index';
import { lintTableComponentRules } from './component-diagnostics/table-rules';

type ComponentRuleHandler = (
  entry: IndexedComponent,
  index: PageLintIndex,
  warnings: TableLintFinding[],
) => void;

const COMPONENT_RULE_HANDLERS: Record<string, ComponentRuleHandler> = {
  barChart: lintBarOrLineChart,
  lineChart: lintBarOrLineChart,
  pieChart: lintPieChart,
  categoryBreakdown: lintCategoryBreakdown,
  filterGroup: lintFilterGroup,
  iocHeader: lintIocHeader,
  mapChart: lintMapChart,
  tabContainer: (entry, _index, warnings): void => lintTabContainer(entry, warnings),
  aiSummary: lintAiSummary,
  table: lintTableComponentRules,
  metricCard: lintMetricCard,
  rankingDetailCard: lintRankingDetailCard,
};

function lintResidualGoldenTitle(index: PageLintIndex, warnings: TableLintFinding[]): void {
  const pageId = asString(index.document.id) ?? '';
  const meta = isRecord(index.document.meta) ? index.document.meta : undefined;
  const title = asString(meta?.title) ?? '';
  if (!title.startsWith('黄金示例：') || pageId.startsWith('golden-')) {
    return;
  }
  warnings.push({
    severity: 'warning',
    code: 'GOLDEN_EXAMPLE_TITLE_RESIDUAL',
    path: '/meta/title',
    relatedPaths: ['/id'],
    message: `页面 "${pageId || '(未命名)'}" 的 meta.title 仍残留黄金示例前缀（"${title}"），克隆改写后必须替换为真实业务标题。`,
    fixOptions: ['将 /meta/title 与 /meta/description 更新为当前业务页面的实际标题与说明'],
  });
}

export function lintCrossNodeRulesWithIndex(
  index: PageLintIndex,
  warnings: TableLintFinding[],
): void {
  lintResidualGoldenTitle(index, warnings);
  lintDataSourceRules(index, warnings);
  lintPlainSectionBareCharts(index, warnings);

  for (const entry of index.components) {
    lintComponentVisibility(entry, index, warnings);
    if (!Object.hasOwn(COMPONENT_RULE_HANDLERS, entry.type)) {
      continue;
    }
    const handler = COMPONENT_RULE_HANDLERS[entry.type];
    if (typeof handler === 'function') {
      handler(entry, index, warnings);
    }
  }
}

export function lintCrossNodeRules(document: JsonObject, warnings: TableLintFinding[]): void {
  lintCrossNodeRulesWithIndex(createPageLintIndex(document), warnings);
}

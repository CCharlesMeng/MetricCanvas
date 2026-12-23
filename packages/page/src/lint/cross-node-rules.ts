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
  lintCompositeCard,
  lintMetricCard,
  lintRankingCard,
  lintSectionLayoutRules,
  lintTabContainer,
} from './component-diagnostics/component-rules';
import { lintDataSourceRules } from './data-source-rules';
import { lintComponentVisibility, lintFilterGroup, lintIocHeader } from './component-diagnostics/filter-rules';
import {
  createPageLintIndex,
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
  advisories?: TableLintFinding[],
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
  compositeCard: (entry, _index, warnings): void => lintCompositeCard(entry, warnings),
  rankingCard: lintRankingCard,
  rankingDetailCard: lintRankingCard,
  aiSummary: lintAiSummary,
  table: lintTableComponentRules,
  metricCard: lintMetricCard,
};

export function lintCrossNodeRulesWithIndex(
  index: PageLintIndex,
  warnings: TableLintFinding[],
  advisories?: TableLintFinding[],
): void {
  lintDataSourceRules(index, warnings);
  lintPlainSectionBareCharts(index, warnings);
  lintSectionLayoutRules(index, warnings);

  for (const entry of index.components) {
    lintComponentVisibility(entry, index, warnings);
    if (!Object.hasOwn(COMPONENT_RULE_HANDLERS, entry.type)) {
      continue;
    }
    const handler = COMPONENT_RULE_HANDLERS[entry.type];
    if (typeof handler === 'function') {
      handler(entry, index, warnings, advisories);
    }
  }
}

export function lintCrossNodeRules(
  document: JsonObject,
  warnings: TableLintFinding[],
  advisories?: TableLintFinding[],
): void {
  lintCrossNodeRulesWithIndex(createPageLintIndex(document), warnings, advisories);
}

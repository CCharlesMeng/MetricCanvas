/**
 * Compile-time exhaustive renderer registry mapping every `Component['type']`
 * to either a direct Svelte widget + type-checked props or a composed snippet key.
 *
 * Imports widgets strictly through declared package/internal entries to preserve
 * architecture boundaries and Embed bundle chunking (`widgets`, `widgets-table`,
 * `widgets-charts`, `runtime-ui`).
 */
import type { Component } from '@metriccanvas/page/internal';
import type { Component as SvelteComponent } from 'svelte';
import {
  BarChart,
  CategoryBreakdown,
  FieldText,
  Gauge,
  KeyValuePanel,
  LineChart,
  PieChart,
  RankingCard,
  RankingDetailCard,
  Table,
  TextBlock,
} from '../../../widgets/src';
import { AiSummary, AiSummaryView } from '../ai-summary';
import type { ComponentDispatchPlan, ComponentDispatchPlanFor } from './plan';
import FilterGroup from '../dashboard/FilterGroup.svelte';
import ReportHeaderView from '../ReportHeaderView.svelte';
import ExpandableTable from '../table/views/ExpandableTable.svelte';

export type ComposedRendererKey =
  | 'iocHeader'
  | 'button'
  | 'metricCard'
  | 'mapChart'
  | 'tabContainer'
  | 'compositeCard';

export type DynamicSvelteComponent = SvelteComponent<Record<string, unknown>>;

export type ResolvedRendererTarget =
  | {
      readonly kind: 'component';
      readonly component: DynamicSvelteComponent;
      readonly props: Record<string, unknown>;
    }
  | { readonly kind: 'composed'; readonly key: ComposedRendererKey }
  | { readonly kind: 'none' };

type ComponentRendererResolver<K extends Component['type']> = (
  plan: ComponentDispatchPlanFor<K>,
) => ResolvedRendererTarget;

export type ComponentRendererRegistry = {
  readonly [K in Component['type']]: ComponentRendererResolver<K>;
};

function directTarget<P extends Record<string, unknown>>(
  component: SvelteComponent<P>,
  props: P,
): ResolvedRendererTarget {
  return {
    kind: 'component',
    component: component as unknown as DynamicSvelteComponent,
    props,
  };
}

function composedTarget(key: ComposedRendererKey): ResolvedRendererTarget {
  return { kind: 'composed', key };
}

export const COMPONENT_RENDERER_REGISTRY = {
  iocHeader: (): ResolvedRendererTarget => composedTarget('iocHeader'),
  filterGroup: (plan): ResolvedRendererTarget => directTarget(FilterGroup, plan.props),
  button: (): ResolvedRendererTarget => composedTarget('button'),
  reportHeader: (plan): ResolvedRendererTarget => directTarget(ReportHeaderView, plan.props),
  text: (plan): ResolvedRendererTarget => directTarget(TextBlock, plan.props),
  aiSummary: (plan): ResolvedRendererTarget =>
    plan.mode === 'export'
      ? directTarget(AiSummaryView, plan.props)
      : directTarget(AiSummary, plan.props),
  tabContainer: (): ResolvedRendererTarget => composedTarget('tabContainer'),
  compositeCard: (): ResolvedRendererTarget => composedTarget('compositeCard'),
  metricCard: (): ResolvedRendererTarget => composedTarget('metricCard'),
  barChart: (plan): ResolvedRendererTarget => directTarget(BarChart, plan.props),
  lineChart: (plan): ResolvedRendererTarget => directTarget(LineChart, plan.props),
  pieChart: (plan): ResolvedRendererTarget => directTarget(PieChart, plan.props),
  rankingCard: (plan): ResolvedRendererTarget => directTarget(RankingCard, plan.props),
  rankingDetailCard: (plan): ResolvedRendererTarget => directTarget(RankingDetailCard, plan.props),
  keyValuePanel: (plan): ResolvedRendererTarget => directTarget(KeyValuePanel, plan.props),
  categoryBreakdown: (plan): ResolvedRendererTarget => directTarget(CategoryBreakdown, plan.props),
  fieldText: (plan): ResolvedRendererTarget => directTarget(FieldText, plan.props),
  gauge: (plan): ResolvedRendererTarget => directTarget(Gauge, plan.props),
  table: (plan): ResolvedRendererTarget => {
    if (plan.mode === 'emptyColumns') {
      return directTarget(Table, plan.props);
    }
    if (plan.mode === 'expandable') {
      return directTarget(ExpandableTable, plan.props);
    }
    if (plan.mode === 'standard') {
      return directTarget(Table, plan.props);
    }
    return { kind: 'none' };
  },
  mapChart: (): ResolvedRendererTarget => composedTarget('mapChart'),
} satisfies ComponentRendererRegistry;

export function resolveComponentRenderer(plan: ComponentDispatchPlan): ResolvedRendererTarget {
  const resolver = COMPONENT_RENDERER_REGISTRY[plan.type] as (
    value: ComponentDispatchPlan,
  ) => ResolvedRendererTarget;
  return resolver(plan);
}

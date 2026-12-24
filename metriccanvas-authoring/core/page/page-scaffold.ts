/**
 * Deterministic Dashboard page scaffold generator (`page.scaffold`).
 *
 * Replaces error-prone "copy huge golden example and trim" with additive
 * archetype + slot composition:
 *   - 4 IOC-approved archetypes (`overview`, `topic`, `detail`, `profile`) + `custom`
 *   - Zero stale components, zero stale filterBindings, zero Schema changes
 *   - Built-in Fail-Closed validation (`validate` + `lintPageTables`)
 *   - Emits `pendingSlots` and `intentSummary` ready for `page.bind` & `page.lint(intentCheck)`
 */
import { walkDocumentComponents } from '../../../packages/page/src/components/component-walk';
import { lintPageTables } from '../../../packages/page/src/lint/table-linter';
import { validate } from '../../../packages/page/src/validate';
import { versionPolicy } from '../../../packages/page/src/version';
import type { PageIntentCheck } from './intent-lint';
import {
  ALLOWED_BODY_COMPONENT_TYPES,
  buildBodyComponent,
  buildKpiStripComponents,
  computeDefaultSpan,
  FORBIDDEN_DASHBOARD_COMPONENT_TYPES,
  nextUniqueId,
  type ComponentSlotSpec,
  type PendingSlotDescriptor,
  type ScaffoldBuildContext,
} from './page-scaffold-components';

export type PageScaffoldArchetype = 'overview' | 'topic' | 'detail' | 'profile' | 'custom';
export type HeaderFilterPreset = 'keyOffice' | 'period' | 'region' | 'currency' | 'monthPoint';

export interface PageScaffoldSpec {
  archetype: PageScaffoldArchetype;
  pageId: string;
  title: string;
  notice?: string;
  header?: {
    back?: boolean | 'auto';
    filters?: HeaderFilterPreset[];
  };
  slots?: {
    kpiStrip?: ComponentSlotSpec[];
    primarySplit?: { left: ComponentSlotSpec; right: ComponentSlotSpec; leftSpan?: number };
    charts?: ComponentSlotSpec[];
    tables?: ComponentSlotSpec[];
    tabs?: Array<{ id?: string; label: string; components: ComponentSlotSpec[] }>;
    narratives?: ComponentSlotSpec[];
    detailArea?: ComponentSlotSpec;
  };
  sections?: Array<{
    id?: string;
    container?: 'plain' | 'card';
    components: ComponentSlotSpec[];
  }>;
}

export interface PageScaffoldResult {
  document: Record<string, unknown>;
  pendingSlots: PendingSlotDescriptor[];
  intentSummary: PageIntentCheck;
}

const VALID_ARCHETYPES = new Set<string>(['overview', 'topic', 'detail', 'profile', 'custom']);
const VALID_HEADER_FILTERS = new Set<string>([
  'keyOffice',
  'period',
  'region',
  'currency',
  'monthPoint',
]);
const PLAIN_PREFERRED_TYPES = new Set(['metricCard', 'tabContainer', 'mapChart', 'text', 'fieldText']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateComponentSpecTree(
  specs: readonly ComponentSlotSpec[],
  path: string,
  errors: Array<{ path: string; message: string }>,
): void {
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const itemPath = `${path}/${i}`;
    if (!isRecord(spec) || typeof spec.type !== 'string') {
      errors.push({ path: itemPath, message: '组件声明必须是含 type 的对象' });
      continue;
    }
    if (FORBIDDEN_DASHBOARD_COMPONENT_TYPES.has(spec.type)) {
      errors.push({
        path: `${itemPath}/type`,
        message: `Dashboard 看板禁止使用 "${spec.type}"，请改用 table 或横向 barChart`,
      });
      continue;
    }
    if (!ALLOWED_BODY_COMPONENT_TYPES.has(spec.type)) {
      errors.push({ path: `${itemPath}/type`, message: `不支持的组件类型 "${spec.type}"` });
      continue;
    }
    if (Array.isArray(spec.tabs)) {
      spec.tabs.forEach((tab, ti): void => {
        if (isRecord(tab) && Array.isArray(tab.components)) {
          validateComponentSpecTree(tab.components, `${itemPath}/tabs/${ti}/components`, errors);
        }
      });
    }
    if (Array.isArray(spec.components)) {
      validateComponentSpecTree(spec.components, `${itemPath}/components`, errors);
    }
  }
}

export function validatePageScaffoldSpec(
  input: unknown,
): Array<{ path: string; message: string }> {
  const errors: Array<{ path: string; message: string }> = [];
  if (!isRecord(input)) {
    return [{ path: '/', message: '输入必须为 JSON 对象' }];
  }
  if (typeof input.archetype !== 'string' || !VALID_ARCHETYPES.has(input.archetype)) {
    errors.push({ path: '/archetype', message: 'archetype 必须为 overview | topic | detail | profile | custom' });
  }
  if (typeof input.pageId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(input.pageId)) {
    errors.push({ path: '/pageId', message: 'pageId 必须为小写字母/数字/连字符（如 partner-overview）' });
  }
  if (typeof input.title !== 'string' || !input.title.trim()) {
    errors.push({ path: '/title', message: 'title 必须为非空字符串' });
  }
  if (isRecord(input.header) && Array.isArray(input.header.filters)) {
    for (const f of input.header.filters) {
      if (typeof f !== 'string' || !VALID_HEADER_FILTERS.has(f)) {
        errors.push({
          path: '/header/filters',
          message: `header.filters 须为字符串数组，允许值：keyOffice | period | region | currency | monthPoint（收到 ${JSON.stringify(f)}）`,
        });
      }
    }
  }
  validateSpecSlotArrays(input, errors);
  return errors;
}

function validateSpecSlotArrays(
  input: Record<string, unknown>,
  errors: Array<{ path: string; message: string }>,
): void {
  if (isRecord(input.slots)) {
    const s = input.slots;
    if (Array.isArray(s.kpiStrip)) validateComponentSpecTree(s.kpiStrip, '/slots/kpiStrip', errors);
    if (isRecord(s.primarySplit)) {
      validateComponentSpecTree(
        [s.primarySplit.left as ComponentSlotSpec, s.primarySplit.right as ComponentSlotSpec],
        '/slots/primarySplit',
        errors,
      );
    }
    if (Array.isArray(s.charts)) validateComponentSpecTree(s.charts, '/slots/charts', errors);
    if (Array.isArray(s.tables)) validateComponentSpecTree(s.tables, '/slots/tables', errors);
    if (Array.isArray(s.narratives)) validateComponentSpecTree(s.narratives, '/slots/narratives', errors);
    if (isRecord(s.detailArea)) {
      validateComponentSpecTree([s.detailArea as unknown as ComponentSlotSpec], '/slots/detailArea', errors);
    }
    if (Array.isArray(s.tabs)) {
      s.tabs.forEach((tab, idx): void => {
        if (isRecord(tab) && Array.isArray(tab.components)) {
          validateComponentSpecTree(tab.components as ComponentSlotSpec[], `/slots/tabs/${idx}/components`, errors);
        }
      });
    }
  }
  if (Array.isArray(input.sections)) {
    input.sections.forEach((sec, idx): void => {
      if (isRecord(sec) && Array.isArray(sec.components)) {
        validateComponentSpecTree(sec.components as ComponentSlotSpec[], `/sections/${idx}/components`, errors);
      }
    });
  }
}

function defaultHeaderFilters(archetype: PageScaffoldArchetype): HeaderFilterPreset[] {
  if (archetype === 'overview' || archetype === 'topic') {
    return ['keyOffice', 'period', 'region'];
  }
  if (archetype === 'detail') {
    return ['period'];
  }
  return [];
}

const HEADER_PRESET_ORDER: Readonly<Record<HeaderFilterPreset, number>> = {
  keyOffice: 0,
  currency: 1,
  period: 2,
  monthPoint: 3,
  region: 4,
};

function buildHeaderSection(
  ctx: ScaffoldBuildContext,
  spec: PageScaffoldSpec,
): Record<string, unknown> {
  const rawPresets = spec.header?.filters ?? defaultHeaderFilters(spec.archetype);
  const presets = [...new Set(rawPresets)].sort(
    (a, b): number => HEADER_PRESET_ORDER[a] - HEADER_PRESET_ORDER[b],
  );
  const headerComponents: Array<Record<string, unknown>> = [];
  for (const preset of presets) {
    if (preset === 'keyOffice') {
      headerComponents.push({
        id: 'hdr-key-office',
        type: 'keyOfficeFilter',
        props: { label: '仅看重点国代', default: false },
      });
      ctx.defaultFilterBindings['key-national-only'] = {
        target: 'boolean',
        queryField: '是否重点国代',
        whenTrue: ['是'],
      };
    } else if (preset === 'period') {
      headerComponents.push({
        id: 'hdr-period',
        type: 'periodFilter',
        props: {
          label: '统计期间',
          precision: 'month',
          periodModes: ['year', 'quarter', 'month', 'last12Months'],
          required: true,
          default: { mode: 'month' },
        },
      });
      ctx.defaultFilterBindings.mtime = { target: 'time' };
    } else if (preset === 'region') {
      headerComponents.push({ id: 'hdr-region', type: 'regionFilter' });
      ctx.defaultFilterBindings.region = {
        target: 'dimension',
        levelQueryFields: { geo: 'geo_pc_code', 'region-dept': '地区部', office: '代表处' },
      };
    } else if (preset === 'currency') {
      ctx.filterIds.add('currency');
      ctx.filters.push({
        id: 'currency',
        type: 'dimension',
        dimension: 'currency_code',
        label: '币种',
        display: 'tabs',
        selection: { mode: 'single', required: true },
        options: [
          { value: 'CNY', label: '人民币' },
          { value: 'USD', label: '美元' },
        ],
        default: ['CNY'],
      });
      headerComponents.push({
        id: 'hdr-currency',
        type: 'filterControl',
        props: { filterId: 'currency' },
      });
      ctx.defaultFilterBindings.currency = { target: 'dimension', queryField: '币种' };
    } else if (preset === 'monthPoint') {
      ctx.filterIds.add('report-month');
      ctx.filters.push({
        id: 'report-month',
        type: 'timePoint',
        granularity: 'month',
        label: '统计月份',
        required: true,
        default: '2026-08',
      });
      headerComponents.push({
        id: 'hdr-month',
        type: 'filterControl',
        props: { filterId: 'report-month' },
      });
      ctx.defaultFilterBindings['report-month'] = { target: 'timePoint', queryField: '统计月份' };
    }
  }
  const back = spec.header?.back ?? (spec.archetype === 'overview' ? false : 'auto');
  const headerId = nextUniqueId(ctx, 'ioc-header', 'page-header');
  const titleProp =
    spec.archetype === 'profile' ? { param: 'project-name' } : spec.title;
  return {
    id: 'page-header-section',
    container: 'plain',
    components: [
      {
        id: headerId,
        type: 'iocHeader',
        layout: { span: 12 },
        props: {
          back,
          identity: { title: titleProp },
          ...(headerComponents.length > 0 ? { components: headerComponents } : {}),
          presentation: {
            layout: 'inline',
            collapse: headerComponents.length > 4 ? 'overflow' : 'none',
          },
        },
      },
    ],
  };
}

function chooseSectionContainer(specs: readonly ComponentSlotSpec[]): 'plain' | 'card' | undefined {
  if (specs.length === 1 && !PLAIN_PREFERRED_TYPES.has(specs[0].type)) {
    return 'card';
  }
  const hasBareChart = specs.some(
    (s): boolean => s.type === 'barChart' || s.type === 'lineChart' || s.type === 'pieChart',
  );
  if (hasBareChart) {
    return specs.every((s): boolean => s.type === 'barChart' || s.type === 'lineChart' || s.type === 'pieChart')
      ? 'card'
      : undefined;
  }
  return 'plain';
}

function buildArchetypeSections(
  ctx: ScaffoldBuildContext,
  spec: PageScaffoldSpec,
): Array<Record<string, unknown>> {
  const sections: Array<Record<string, unknown>> = [buildHeaderSection(ctx, spec)];
  if (spec.notice) {
    sections.push({
      id: 'scope-notice-section',
      container: 'plain',
      components: [buildBodyComponent(ctx, { type: 'text', body: spec.notice, variant: 'plain' }, 12)],
    });
  }
  if (spec.archetype === 'custom' && Array.isArray(spec.sections)) {
    spec.sections.forEach((sec, idx): void => {
      const perSpan = computeDefaultSpan(sec.components.length);
      const container = sec.container ?? chooseSectionContainer(sec.components);
      sections.push({
        id: sec.id?.trim() || `section-${idx + 1}`,
        ...(container ? { container } : {}),
        components: sec.components.map((c) => buildBodyComponent(ctx, c, perSpan)),
      });
    });
    return sections;
  }
  appendSlotSections(ctx, spec, sections);
  return sections;
}

function appendSlotSections(
  ctx: ScaffoldBuildContext,
  spec: PageScaffoldSpec,
  sections: Array<Record<string, unknown>>,
): void {
  const slots = spec.slots ?? {};
  if (slots.kpiStrip?.length) {
    const perSpan = computeDefaultSpan(slots.kpiStrip.length);
    sections.push({
      id: 'kpi-strip-section',
      container: 'plain',
      components: buildKpiStripComponents(ctx, slots.kpiStrip, perSpan),
    });
  }
  if (slots.primarySplit) {
    const leftSpan = slots.primarySplit.leftSpan ?? 8;
    const rightSpan = Math.max(1, 12 - leftSpan);
    const hasBareChart = [slots.primarySplit.left.type, slots.primarySplit.right.type].some(
      (t): boolean => t === 'pieChart' || t === 'barChart' || t === 'lineChart',
    );
    sections.push({
      id: 'primary-split-section',
      ...(hasBareChart ? {} : { container: 'plain' }),
      components: [
        buildBodyComponent(ctx, slots.primarySplit.left, leftSpan),
        buildBodyComponent(ctx, slots.primarySplit.right, rightSpan),
      ],
    });
  }
  if (slots.charts?.length) {
    const perSpan = computeDefaultSpan(slots.charts.length);
    sections.push({
      id: 'charts-section',
      container: 'card',
      components: slots.charts.map((c) => buildBodyComponent(ctx, c, perSpan)),
    });
  }
  if (slots.tables?.length) {
    slots.tables.forEach((tbl, idx): void => {
      sections.push({
        id: `table-section-${idx + 1}`,
        container: 'card',
        components: [buildBodyComponent(ctx, tbl, 12)],
      });
    });
  }
  if (slots.tabs?.length) {
    sections.push({
      id: 'detail-tabs-section',
      container: 'plain',
      components: [buildBodyComponent(ctx, { type: 'tabContainer', tabs: slots.tabs }, 12)],
    });
  }
  if (slots.detailArea) {
    const container = chooseSectionContainer([slots.detailArea]);
    sections.push({
      id: 'detail-area-section',
      ...(container ? { container } : {}),
      components: [buildBodyComponent(ctx, slots.detailArea, 12)],
    });
  }
  if (slots.narratives?.length) {
    const perSpan = computeDefaultSpan(slots.narratives.length);
    sections.push({
      id: 'narratives-section',
      container: 'plain',
      components: slots.narratives.map((c) =>
        buildBodyComponent(ctx, { ...c, variant: c.variant ?? 'narrativeShort' }, perSpan),
      ),
    });
  }
}

function summarizeIntent(
  document: Record<string, unknown>,
  pendingSlots: readonly PendingSlotDescriptor[],
): PageIntentCheck {
  const counts = new Map<string, number>();
  walkDocumentComponents(document, (component): void => {
    if (typeof component.type === 'string' && component.type !== 'iocHeader') {
      counts.set(component.type, (counts.get(component.type) ?? 0) + 1);
    }
  });
  return {
    requiredTypes: [...counts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([type, minCount]) => ({ type, minCount })),
    forbiddenTypes: ['rankingCard', 'rankingDetailCard'],
    pendingSlots: pendingSlots.map((s) => s.slotId),
  };
}

export function scaffoldDashboardPage(spec: PageScaffoldSpec): PageScaffoldResult {
  const ctx: ScaffoldBuildContext = {
    dataSources: {},
    filters: [],
    filterIds: new Set<string>(),
    defaultFilterBindings: {},
    defaultParamBindings:
      spec.archetype === 'profile'
        ? { 'entity-id': { target: 'dimension', queryField: '__PENDING_PARAM_ID__' } }
        : {},
    pendingSlots: [],
    usedComponentIds: new Set<string>(),
    seq: 0,
  };
  const sections = buildArchetypeSections(ctx, spec);
  const document: Record<string, unknown> = {
    schemaVersion: versionPolicy.current,
    id: spec.pageId,
    layout: 'dashboard',
    meta: { title: spec.title },
    ...(spec.archetype === 'profile'
      ? {
          params: {
            query: {
              dimensions: [
                {
                  id: 'entity-id',
                  dim_name: '__PENDING_PARAM_ID__',
                  dim_value_list: ['ID-001'],
                  required: false,
                  label: '对象编码',
                },
              ],
            },
            display: [
              { id: 'project-name', type: 'string', value: spec.title, label: '名称' },
            ],
          },
        }
      : {}),
    ...(ctx.filters.length > 0 ? { filters: ctx.filters } : {}),
    dataSources: ctx.dataSources,
    sections,
  };
  const intentSummary = summarizeIntent(document, ctx.pendingSlots);
  return { document, pendingSlots: ctx.pendingSlots, intentSummary };
}

export function validateScaffoldOutput(document: Record<string, unknown>): {
  errors: ReturnType<typeof validate>;
  lint: ReturnType<typeof lintPageTables>;
} {
  return { errors: validate(document), lint: lintPageTables(document) };
}

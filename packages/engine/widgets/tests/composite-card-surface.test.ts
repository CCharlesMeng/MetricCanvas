import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compositeCardChildTypes } from '@metriccanvas/page/internal';

/**
 * 「卡里不套卡」的机器判据(ADR-0053 要求的那次准入实证)。
 *
 * 白名单子组件如果自己有一张卡面(白底、圆角、内边距、边框、阴影),放进组合卡
 * 就成了两层卡面,而子组件不认识自己被谁装着,压不平只能由卡壳来做。因此协议侧
 * 的白名单与呈现侧的压平清单必须逐项对上——`keyValuePanel` 曾经就是白名单里
 * 唯一一个表面写成字面量、压不平的成员,这份测试钉住的正是那个缺口。
 *
 * 口径:表面量族的名字以 `-surface` / `-padding` / `-radius` / `-border` /
 * `-border-width` / `-shadow` 结尾,这正是既有两族(`--mc-metric-panel-*`、
 * `--mc-gauge-*`)的词汇;`--mc-color-*` 是色板层的名字,不是谁的表面量。
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const componentsDir = path.join(here, '../src/components');

/** 白名单成员 → 它的纯渲染组件文件。新准入一种就必须在这里给出文件。 */
const WIDGET_FILES: Record<string, string> = {
  // 摘要复用现有 SDT / reportInline 呈现，运行时视图自己不增加卡面。
  aiSummary: '../../../runtime-ui/src/ai-summary/view/AiSummaryView.svelte',
  filterGroup: '../../../runtime-ui/src/dashboard/FilterGroup.svelte',
  barChart: 'bar-chart/BarChart.svelte',
  lineChart: 'line-chart/LineChart.svelte',
  mapChart: 'map-chart/MapChart.svelte',
  metricCard: 'metric-card/MetricCard.svelte',
  pieChart: 'pie-chart/PieChart.svelte',
  gauge: 'gauge/Gauge.svelte',
  keyValuePanel: 'key-value-panel/KeyValuePanel.svelte',
  categoryBreakdown: 'category-breakdown/CategoryBreakdown.svelte',
};

const SURFACE_SUFFIXES = ['-surface', '-padding', '-radius', '-border', '-border-width', '-shadow'];

/** 压平值:表面必须真的消失,而不是换一个别的表面。 */
const FLAT_VALUES = new Set(['transparent', 'none', '0', '0px']);

function source(relative: string): string {
  return readFileSync(path.join(componentsDir, relative), 'utf8');
}

/** 全部纯渲染与运行时包的样式承载文件;赋值点判定按仓扫,不按包信任。 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): string[] => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // 构建副本中的组件并非额外源码赋值点；构建前后使用同一审计范围。
      return ['node_modules', 'dist', '.svelte-kit'].includes(entry.name) ? [] : sourceFiles(full);
    }
    const inSource = full.includes(`${path.sep}src${path.sep}`);
    return inSource && /\.(?:svelte|ts|css)$/.test(entry.name) ? [full] : [];
  });
}

function isSurfaceToken(name: string): boolean {
  if (name.startsWith('--mc-color-')) {
    return false;
  }
  return SURFACE_SUFFIXES.some((suffix): boolean => name.endsWith(suffix));
}

/** 组件在自己的样式里**读**到的表面量。 */
function surfaceTokensRead(css: string): string[] {
  const names = [...css.matchAll(/var\((?<token>--mc-[a-z0-9-]+)/g)].map(
    (match): string => match.groups?.token ?? '',
  );
  return [...new Set(names.filter(isSurfaceToken))].sort();
}

/** 组合卡卡内作用域**写**下的量,即压平清单。 */
function flattenedInCardScope(): Map<string, string> {
  const css = source('composite-card/CompositeCard.svelte');
  // 卡壳自己消费外框，子内容网格再压平指标外框；两处都是所有子组件的祖先。
  const scopes = [...css.matchAll(/^ {2}\.(?:composite-card|composite-grid)\s*\{(?<body>[^}]*)\}/gm)];
  expect(scopes, '组合卡卡壳与内容网格作用域必须存在').toHaveLength(2);
  return new Map(
    scopes.flatMap((scope): Array<readonly [string, string]> =>
      [...(scope.groups?.body ?? '').matchAll(/(?<name>--mc-[a-z0-9-]+)\s*:\s*(?<value>[^;]+);/g)]
        .filter((match): boolean => isSurfaceToken(match.groups?.name ?? ''))
        .map(
          (match): readonly [string, string] =>
            [match.groups?.name ?? '', (match.groups?.value ?? '').trim()] as const,
        ),
    ),
  );
}

describe('组合卡的卡内表面压平', (): void => {
  it('独立指标面板使用白色内容底，嵌入组合卡时仍允许压平', (): void => {
    const metric = source('metric-card/MetricCard.svelte');
    const panel = /^ {2}\.metric-panel\s*\{(?<body>[^}]*)\}/m.exec(metric)?.groups?.body ?? '';
    expect(panel).toContain(
      'background: var(--mc-metric-panel-surface, var(--mc-color-surface, #fff));',
    );
    expect(flattenedInCardScope().get('--mc-metric-panel-surface')).toBe('transparent');
  });

  it('压平清单覆盖白名单里每一个有自己表面的子组件，一个不漏', (): void => {
    const flattened = flattenedInCardScope();
    const missing: string[] = [];
    for (const [type, file] of Object.entries(WIDGET_FILES)) {
      for (const token of surfaceTokensRead(source(file))) {
        if (!flattened.has(token)) {
          missing.push(`${type}: ${token}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('压平清单里没有多余项：写下的每个量都真有子组件在读', (): void => {
    const read = new Set(
      Object.values(WIDGET_FILES).flatMap((file): string[] => surfaceTokensRead(source(file))),
    );
    expect([...flattenedInCardScope().keys()].filter((token): boolean => !read.has(token))).toEqual(
      [],
    );
  });

  it('压平值让表面真的消失，而不是换成另一张卡面', (): void => {
    const kept = [...flattenedInCardScope()].filter(
      ([, value]): boolean => !FLAT_VALUES.has(value),
    );
    expect(kept).toEqual([]);
  });

  it('白名单每个成员都指到一个组件文件：准入一种就得补一次实证', (): void => {
    expect([...compositeCardChildTypes].sort()).toEqual(Object.keys(WIDGET_FILES).sort());
  });

  it('信息面板的表面全部走 token，不留字面量', (): void => {
    const css = source('key-value-panel/KeyValuePanel.svelte');
    const panel = /\.key-value-panel\s*\{(?<body>[^}]*)\}/.exec(css)?.groups?.body ?? '';

    expect(surfaceTokensRead(panel)).toEqual([
      '--mc-key-value-panel-padding',
      '--mc-key-value-panel-radius',
      '--mc-key-value-panel-surface',
    ]);
    // 报表形态的取值留在消费点的 var() 缺省值里:白底、16px 圆角、19px 内边距。
    expect(panel).toContain('var(--mc-key-value-panel-padding, 19px)');
    expect(panel).toContain('var(--mc-radius-section, 16px)');
  });

  /*
   * 报表形态零回归的机器判据。信息面板的表面在两档形态下取值相同,因此这三个量
   * 按布局形态定义点的规则①不进 `.page-content.layout-dashboard`——它们只为
   * 「卡内压平」而存在。只要卡内作用域是唯一的赋值点,卡外(两档形态都算)读到的
   * 就一定是消费点的 var() 缺省值,也就是改动前的那三个字面量。
   */
  it('信息面板的表面量只在卡内作用域被赋值：卡外两档形态都退回缺省值', (): void => {
    const definitions = sourceFiles(path.join(here, '../../')).filter((file): boolean =>
      /--mc-key-value-panel-[a-z-]+\s*:/.test(readFileSync(file, 'utf8')),
    );
    expect(definitions.map((file): string => path.basename(file))).toEqual([
      'CompositeCard.svelte',
    ]);
  });

  it('饼图与分类明细没有自己的表面，因此不需要压平', (): void => {
    for (const file of [WIDGET_FILES.pieChart, WIDGET_FILES.categoryBreakdown]) {
      expect(surfaceTokensRead(source(file))).toEqual([]);
    }
  });

  it('组合卡给满宽 compactSummary 下发横排上下文，窄容器保留纵排回退', (): void => {
    const card = source('composite-card/CompositeCard.svelte');
    const metric = source('metric-card/MetricCard.svelte');

    expect(card).toMatch(/\.composite-grid\s*\{[^}]*--mc-compact-summary-flow:\s*column;/s);
    expect(card).toMatch(/\.composite-card\s*\{[^}]*min-height:\s*280px;/s);
    expect(metric).toContain('grid-auto-flow: var(--mc-compact-summary-flow, row);');
    expect(metric).toMatch(
      /@container \(max-width: 230px\)[\s\S]*?\.metric-panel \.metric-values\s*\{[^}]*grid-auto-flow:\s*row;/,
    );
  });

  it('详情页还原只靠有限 variant，不把页面 id 写进共享 Widget', (): void => {
    const files = [
      'report-header/ReportHeader.svelte',
      'key-value-panel/KeyValuePanel.svelte',
      'composite-card/CompositeCard.svelte',
      'table/Table.svelte',
      'field-text/FieldText.svelte',
    ];
    const combined = files.map(source).join('\n');

    expect(combined).not.toContain('ioc-project-detail');
    expect(source('report-header/ReportHeader.svelte')).toContain('project-detail');
    expect(source('key-value-panel/KeyValuePanel.svelte')).toContain('detail-summary');
    expect(source('key-value-panel/KeyValuePanel.svelte')).toContain('detail-norm-matrix');
    expect(source('composite-card/CompositeCard.svelte')).toContain('project-norms');
    expect(source('table/Table.svelte')).toContain('forecast-matrix');
    expect(source('field-text/FieldText.svelte')).toContain('narrative-short');
    expect(source('field-text/FieldText.svelte')).toContain('narrative-long');
  });

  it('指标网格是受控呈现档，不依赖机会点页 id 或文案', (): void => {
    const card = source('composite-card/CompositeCard.svelte');
    expect(card).toContain("variant?: 'compact' | 'projectNorms' | 'metricGrid'");
    expect(card).toContain("class:metric-grid={variant === 'metricGrid'}");
    expect(card).toMatch(/\.metric-grid\s*\{[^}]*padding:\s*20px;/s);
    expect(card).not.toContain('ioc-opportunity-analysis');
    expect(card).not.toContain('机会点');
  });

  it('详情页指标矩阵保留 90px 下限并允许配置的多行内容增高', (): void => {
    const css = source('key-value-panel/KeyValuePanel.svelte');
    const matrixList = /\.detail-norm-matrix dl\s*\{(?<body>[^}]*)\}/.exec(css)?.groups?.body ?? '';
    const matrixHeader = /\.detail-norm-matrix dt\s*\{(?<body>[^}]*)\}/.exec(css)?.groups?.body ?? '';
    const matrixValue =
      [...css.matchAll(/\.detail-norm-matrix dd\s*\{(?<body>[^}]*)\}/g)]
        .map((match): string => match.groups?.body ?? '')
        .find((block): boolean => block.includes('height: 58px;')) ?? '';

    expect(matrixList).toContain('min-height: 90px;');
    expect(matrixList).toContain('overflow: visible;');
    expect(matrixList).not.toContain('border-top:');
    expect(matrixHeader).toContain('min-height: 32px;');
    expect(matrixHeader).toContain('border-top: 1px solid rgb(0 0 0 / 0.15);');
    expect(matrixValue).toContain('min-height: 58px;');
  });

  it('详情页头使用可操作的返回箭头，两个标签按 12px 紧凑排列', (): void => {
    const header = source('report-header/ReportHeader.svelte');
    const tags = /\.project-detail \.tags\s*\{(?<body>[^}]*)\}/.exec(header)?.groups?.body ?? '';
    const tag = /\.project-detail \.tags span\s*\{(?<body>[^}]*)\}/.exec(header)?.groups?.body ?? '';

    expect(header).toContain('<button');
    expect(header).toContain('aria-label={ui.backToPrevious}');
    expect(header).toContain('onclick={onback}');
    expect(tags).toContain('display: flex;');
    expect(tags).toContain('gap: 12px;');
    expect(tag).toContain('position: static;');
    expect(header).not.toContain('left: 390px;');
  });

  it('详情页有限 variant 恒占满组件布局盒并只按容器宽度回流', (): void => {
    const header = source('report-header/ReportHeader.svelte');
    const summary = source('key-value-panel/KeyValuePanel.svelte');
    const norms = source('composite-card/CompositeCard.svelte');
    const table = source('table/Table.svelte');
    const narrative = source('field-text/FieldText.svelte');

    expect(header).toMatch(/\.report-header\.project-detail\s*\{[^}]*width:\s*100%;/s);
    expect(summary).toMatch(/\.detail-summary\s*\{[^}]*width:\s*100%;/s);
    expect(norms).toMatch(/\.project-norms\s*\{[^}]*width:\s*100%;/s);
    expect(table).toMatch(/\.table-widget\.forecast-matrix\s*\{[^}]*width:\s*100%;/s);
    expect(narrative).toMatch(/\.field-text\.narrative\s*\{[^}]*width:\s*100%;/s);

    for (const component of [header, summary, norms, table, narrative]) {
      expect(component).not.toContain('@media (max-width');
    }
    for (const component of [header, summary, norms]) {
      expect(component).toContain('@container mc-component-box');
    }
    expect(table).not.toContain('@container mc-component-box');
    expect(narrative).not.toContain('@container mc-component-box');
    expect(table).toMatch(
      /\.forecast-matrix > \.scroll\s*\{[^}]*width:\s*100%;[^}]*overflow-x:\s*auto;/s,
    );
    expect(table).toContain('style:--table-content-min-width={`${columnWidthTotal}px`}');
    expect(table).toMatch(
      /\.forecast-matrix > :where\(\.scroll,\.content-frame\) > table\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*var\(--table-content-min-width\);/s,
    );
    expect(table).not.toContain('1584px');
    expect(narrative).not.toContain('(max-width: 1678px)');
    expect(narrative).not.toMatch(/padding:\s*14px\s+(?:370|175|1180)px/);
    const shortNarrative =
      /\.narrative-short\s*\{(?<body>[^}]*)\}/.exec(narrative)?.groups?.body ?? '';
    expect(shortNarrative).toContain('min-height: 180px;');
    expect(shortNarrative).not.toMatch(/(?:^|[;\n])\s*height:/);
  });

  it('纯渲染 Widget 不读取 viewport，离散响应只读取组件或自身局部布局盒', (): void => {
    const widgetSources = sourceFiles(componentsDir)
      .filter((file): boolean => file.endsWith('.svelte'))
      .map((file): string => readFileSync(file, 'utf8'));

    for (const component of widgetSources) {
      expect(component).not.toContain('@media (max-width');
    }
    expect(source('metric-card/MetricCard.svelte')).not.toContain('@container mc-component-box');
    expect(source('metric-card/MetricCard.svelte')).toContain('@container (max-width: 230px)');
    expect(source('map-chart/MapChart.svelte')).toContain(
      '@container mc-component-box (max-width: 960px)',
    );
    const mapChartSource = source('map-chart/MapChart.svelte');
    expect(mapChartSource).toContain('<svelte:options css="injected" />');
    expect(mapChartSource).toContain('{#if onback && !staticExport}');
    expect(mapChartSource).toContain('data-map-back');
    expect(mapChartSource).toContain('ui.back');
  });

  it('报表形态统一卡片与图表标题 token、图表标题底距及表格字体继承，且不改变看板覆写', (): void => {
    const surface = source('../../../runtime-ui/src/surface/SurfacePageContent.svelte');
    const section = source('../../../runtime-ui/src/RuntimeSection.svelte');
    const reportBlock =
      /\.page-content\[data-page-layout-form='report'\]\s*\{(?<body>[^}]*)\}/.exec(surface)?.groups
        ?.body ?? '';
    const dashboardBlock =
      /\.page-content\.layout-dashboard\s*\{(?<body>[\s\S]*?)\n {2}\}/.exec(surface)?.groups
        ?.body ?? '';

    expect(reportBlock).toContain('--mc-card-title-font-size: 16px;');
    expect(reportBlock).toContain('--mc-card-title-font-weight: 600;');
    expect(reportBlock).toContain('--mc-card-title-line-height: 24px;');
    expect(reportBlock).toContain(
      '--mc-card-title-color: var(--mc-color-report-heading, #121e3b);',
    );
    expect(reportBlock).toContain('--mc-card-title-margin-bottom: 14px;');
    expect(reportBlock).toContain('--mc-chart-title-margin-bottom: 16px;');
    expect(reportBlock).toContain('--mc-table-heading-min-height: 24px;');
    expect(dashboardBlock).toContain('--mc-card-title-font-weight: 500;');
    expect(dashboardBlock).toContain('--mc-card-title-color: #191919;');
    expect(dashboardBlock).not.toContain('--mc-chart-title-margin-bottom');
    expect(dashboardBlock).not.toContain('--mc-table-heading-min-height');

    // 仅报表形态窄卡（3-4 列，内容宽 ≤ 380px）自动微降标题字号与间距；panel 内去重 padding
    expect(section).toMatch(
      new RegExp(
        [
          '@container mc-component-box \\(max-width: 380px\\)\\s*\\{\\s*',
          ":global\\(\\[data-page-layout-form='report'\\]\\) \\.cell > :global\\(\\*\\)\\s*\\{[^}]*",
          '--mc-card-title-font-size:\\s*14px;[^}]*',
          '--mc-card-title-line-height:\\s*22px;[^}]*',
          '--mc-chart-title-margin-bottom:\\s*12px;',
        ].join(''),
        's',
      ),
    );
    expect(section).toMatch(
      new RegExp(
        [
          ":global\\(\\[data-page-layout-form='report'\\]\\) \\.container-panel > \\.section-grid > \\.cell\\[data-component-type='keyValuePanel'\\],\\s*",
          ":global\\(\\[data-page-layout-form='report'\\]\\) \\.container-panel > \\.section-grid > \\.cell\\[data-component-type='fieldText'\\]",
          '\\s*\\{[^}]*padding:\\s*0;',
        ].join(''),
        's',
      ),
    );
    expect(section).toMatch(
      new RegExp(
        [
          ":global\\(\\[data-page-layout-form='report'\\]\\) \\.container-panel > \\.section-grid > \\.cell\\[data-component-type='gauge'\\]",
          '\\s*\\{[^}]*--mc-gauge-padding:\\s*0;',
        ].join(''),
        's',
      ),
    );

    for (const file of [
      'ranking-card/RankingCard.svelte',
      'ranking-detail-card/RankingDetailCard.svelte',
      'metric-card/MetricCard.svelte',
    ]) {
      const css = source(file);
      expect(css, file).toContain('var(--mc-card-title-font-size');
      expect(css, file).toContain('var(--mc-card-title-font-weight');
      expect(css, file).toContain('var(--mc-card-title-line-height');
      expect(css, file).toContain('var(--mc-card-title-color');
    }

    for (const file of [
      'bar-chart/BarChart.svelte',
      'line-chart/LineChart.svelte',
      'pie-chart/PieChart.svelte',
      'map-chart/MapChart.svelte',
    ]) {
      const css = source(file);
      expect(css, file).toContain('margin: 0 0 var(--mc-chart-title-margin-bottom, 10px);');
      expect(css, file).toContain('font-size: var(--mc-card-title-font-size, 16px);');
      expect(css, file).toContain('font-weight: var(--mc-card-title-font-weight, 600);');
      expect(css, file).toContain('line-height: var(--mc-card-title-line-height, 24px);');
      expect(css, file).toContain('text-align: left;');
    }

    const tableHeading = source('table/header/TableHeading.svelte');
    expect(tableHeading).toContain('min-height: var(--mc-table-heading-min-height, 30px);');
    expect(tableHeading).toContain('margin-bottom: var(--mc-card-title-margin-bottom, 12px);');

    for (const file of [
      'table/Table.svelte',
      'table/header/TableHeading.svelte',
      'table/TableToolbar.svelte',
      'table/TablePagination.svelte',
    ]) {
      expect(source(file), file).not.toContain('PingFangSC-Regular');
    }
  });

  it('看板形态覆写中性灰辅面且缺省容器下自带白卡的指标/仪表/键值面板不套蓝壳', () => {
    const surface = source('../../../runtime-ui/src/surface/SurfacePageContent.svelte');
    const section = source('../../../runtime-ui/src/RuntimeSection.svelte');
    const dashboardBlock =
      /\.page-content\.layout-dashboard\s*\{(?<body>[\s\S]*?)\n  \}/.exec(surface)?.groups?.body ??
      '';

    expect(dashboardBlock).toContain('--mc-color-surface-subtle: #f5f5f5;');
    expect(dashboardBlock).toContain('--mc-metric-card-padding: 16px 20px;');
    expect(dashboardBlock).toContain('--mc-metric-card-radius: var(--mc-radius-section);');
    expect(section).toMatch(
      /:global\(\[data-page-layout-form='dashboard'\]\)\s*\.metric-cell:not\(\.metric-connection-cell\):not\(\.connect-previous\),[\s\S]*?:global\(\[data-page-layout-form='dashboard'\]\)\s*\.cell\[data-component-type='keyValuePanel'\]:not\(\.connect-previous\)\s*\{[^}]*padding:\s*0;[^}]*background:\s*transparent;/s
    );
  });

  it('页签容器默认形态对齐 20px 内边距、消除内置表格叠加内边距，并收窄 analysisStack 表格选择器', (): void => {
    const tabContainer = source('tab-container/TabContainer.svelte');
    const containerBody =
      /^ {2}\.tab-container\s*\{(?<body>[^}]*)\}/m.exec(tabContainer)?.groups?.body ?? '';
    const headingBody = /^ {2}h3\s*\{(?<body>[^}]*)\}/m.exec(tabContainer)?.groups?.body ?? '';
    const tabListBody =
      /^ {2}\.tab-list\s*\{(?<body>[^}]*)\}/m.exec(tabContainer)?.groups?.body ?? '';
    const panelBody =
      /^ {2}\.tab-panel\s*\{(?<body>[^}]*)\}/m.exec(tabContainer)?.groups?.body ?? '';
    const stackTableBody =
      /\.analysis-stack\s+:global\(\.table-widget > \.scroll > table\)\s*\{(?<body>[^}]*)\}/.exec(
        tabContainer,
      )?.groups?.body ?? '';

    expect(containerBody).toContain('min-height: 320px;');
    expect(headingBody).toContain('padding: 16px 20px 0;');
    expect(tabListBody).toContain('margin: 10px 20px 0;');
    expect(tabListBody).toContain('padding: 0;');
    expect(panelBody).toContain('padding: 16px 20px 16px;');
    expect(panelBody).toContain('--mc-table-padding-top: 0px;');
    expect(panelBody).toContain('--mc-table-padding-inline: 0px;');
    expect(stackTableBody).toContain('min-width: 1200px;');
    expect(tabContainer).not.toContain('.analysis-stack :global(table)');
  });

  it('定性叙事卡片与正文槽使用 flex: 1，支持同行多列等高拉伸', (): void => {
    const narrative = source('field-text/FieldText.svelte');
    const cardBody =
      /\.field-text\.narrative\s*\{(?<body>[^}]*)\}/.exec(narrative)?.groups?.body ?? '';
    const paragraphBody =
      /\.narrative > p\s*\{(?<body>[^}]*)\}/.exec(narrative)?.groups?.body ?? '';

    expect(cardBody).toContain('flex: 1;');
    expect(cardBody).not.toContain('flex: none;');
    expect(paragraphBody).toContain('flex: 1;');
    expect(paragraphBody).not.toContain('flex: none;');
  });
});

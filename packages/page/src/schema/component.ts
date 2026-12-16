import { z } from 'zod';
import { iocHeaderComponentZ } from './components/ioc-header';
import { filterGroupComponentZ } from './components/filter-group';
import { buttonComponentZ } from './components/button';
import { reportHeaderComponentZ } from './components/report-header';
import { metricCardComponentZ } from './components/metric-card';
import { barChartComponentZ, lineChartComponentZ, pieChartComponentZ } from './components/charts';
import { tableComponentZ } from './components/table';
import { mapChartComponentZ } from './components/map-chart';
import { gaugeComponentZ } from './components/gauge';
import { tabContainerComponentZ } from './components/tab-container';
import { compositeCardComponentZ } from './components/composite-card';
import { categoryBreakdownComponentZ } from './components/category-breakdown';
import { rankingCardComponentZ } from './components/ranking-card';
import { rankingDetailCardComponentZ } from './components/ranking-detail-card';
import { textComponentZ } from './components/text';
import { fieldTextComponentZ } from './components/field-text';
import { keyValuePanelComponentZ } from './components/key-value-panel';
import { aiSummaryComponentZ } from './components/ai-summary';

/**
 * 组件顺序即 `pages/*.json` 中 `section.components` 的候选顺序，
 * 也是 `componentCatalog` 目录的枚举顺序——三者曾经手写三遍，
 * 现在都从这一个判别联合派生。
 */
export const componentSchemas: readonly [
  typeof reportHeaderComponentZ,
  typeof metricCardComponentZ,
  typeof barChartComponentZ,
  typeof lineChartComponentZ,
  typeof pieChartComponentZ,
  typeof tableComponentZ,
  typeof mapChartComponentZ,
  typeof gaugeComponentZ,
  typeof tabContainerComponentZ,
  typeof compositeCardComponentZ,
  typeof rankingCardComponentZ,
  typeof rankingDetailCardComponentZ,
  typeof keyValuePanelComponentZ,
  typeof categoryBreakdownComponentZ,
  typeof fieldTextComponentZ,
  typeof textComponentZ,
  typeof aiSummaryComponentZ,
  typeof buttonComponentZ,
  typeof filterGroupComponentZ,
  typeof iocHeaderComponentZ,
] = [
  reportHeaderComponentZ,
  metricCardComponentZ,
  barChartComponentZ,
  lineChartComponentZ,
  pieChartComponentZ,
  tableComponentZ,
  mapChartComponentZ,
  gaugeComponentZ,
  tabContainerComponentZ,
  compositeCardComponentZ,
  rankingCardComponentZ,
  rankingDetailCardComponentZ,
  keyValuePanelComponentZ,
  categoryBreakdownComponentZ,
  fieldTextComponentZ,
  textComponentZ,
  aiSummaryComponentZ,
  buttonComponentZ,
  filterGroupComponentZ,
  iocHeaderComponentZ,
] as const;

// Preserve the exact component tuple without expanding every nested schema in package declarations.
export const componentZ: z.ZodDiscriminatedUnion<typeof componentSchemas, 'type'> =
  z.discriminatedUnion('type', componentSchemas);

export {
  iocHeaderComponentZ,
  filterGroupComponentZ,
  buttonComponentZ,
  reportHeaderComponentZ,
  metricCardComponentZ,
  barChartComponentZ,
  lineChartComponentZ,
  pieChartComponentZ,
  tableComponentZ,
  mapChartComponentZ,
  gaugeComponentZ,
  tabContainerComponentZ,
  compositeCardComponentZ,
  rankingCardComponentZ,
  rankingDetailCardComponentZ,
  keyValuePanelComponentZ,
  categoryBreakdownComponentZ,
  fieldTextComponentZ,
  textComponentZ,
  aiSummaryComponentZ,
};
export { compositeCardChildTypes, compositeCardChildZ } from './components/composite-card';
export {
  chartSeriesZ,
  barChartSeriesZ,
  barSeriesRoleZ,
} from './components/charts';
export {
  tableColumnNodeZ,
  type TableColumn,
  type TableColumnGroup,
  type TableColumnNode,
  type TableCellSelection,
  type TableSelectionWrite,
} from './components/table';

import { type Component, isDataComponent } from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import {
  COMPONENT_HOST_POLICIES,
  type ComponentHostPolicyMap,
  rendersWithoutWidgetHost,
} from '../../src/component-dispatch/widget-host-state';

/**
 * `rendersWithoutWidgetHost` 与 `isDataComponent` 是同一条判定的两个方向:
 * 声明数据槽的组件才有加载态与错误态可呈现。两者曾各自列一遍类型名,新增纯容器
 * 只改了一边(组合卡),这份测试把「方向相反、内容互补」与编译期穷尽性钉住。
 */
function component(type: Component['type']): Component {
  return { id: 'probe', type, layout: { span: 6 }, props: {} } as unknown as Component;
}

const CONTAINERS = ['tabContainer', 'compositeCard'] as const;
const CHROME = ['iocHeader', 'filterGroup', 'button', 'reportHeader', 'text', 'aiSummary'] as const;
const DATA_COMPONENTS = [
  'metricCard',
  'barChart',
  'lineChart',
  'pieChart',
  'table',
  'mapChart',
  'gauge',
  'rankingCard',
  'rankingDetailCard',
  'keyValuePanel',
  'categoryBreakdown',
  'fieldText',
] as const;

const ALL_COMPONENT_TYPES = {
  iocHeader: true,
  filterGroup: true,
  button: true,
  reportHeader: true,
  text: true,
  aiSummary: true,
  tabContainer: true,
  compositeCard: true,
  metricCard: false,
  barChart: false,
  lineChart: false,
  pieChart: false,
  table: false,
  mapChart: false,
  gauge: false,
  rankingCard: false,
  rankingDetailCard: false,
  keyValuePanel: false,
  categoryBreakdown: false,
  fieldText: false,
} satisfies Record<Component['type'], boolean>;

describe('rendersWithoutWidgetHost', (): void => {
  it('两个纯容器都不经 WidgetHost:加载态与错误态归各自的子组件', (): void => {
    for (const type of CONTAINERS) {
      expect(rendersWithoutWidgetHost(component(type))).toBe(true);
    }
  });

  it('不声明数据槽的装饰与生成型组件也不经 WidgetHost', (): void => {
    for (const type of CHROME) {
      expect(rendersWithoutWidgetHost(component(type))).toBe(true);
    }
  });

  it('声明数据槽的组件一律经 WidgetHost,新增的分类明细也在内', (): void => {
    for (const type of DATA_COMPONENTS) {
      expect(rendersWithoutWidgetHost(component(type))).toBe(false);
    }
  });

  it('与 isDataComponent 逐个类型互补且穷尽覆盖所有 Component["type"]', (): void => {
    const policyMap: ComponentHostPolicyMap = COMPONENT_HOST_POLICIES;
    const allTypes = Object.keys(ALL_COMPONENT_TYPES) as Component['type'][];
    expect(Object.keys(policyMap).sort()).toEqual([...allTypes].sort());
    for (const type of allTypes) {
      const probe = component(type);
      expect(rendersWithoutWidgetHost(probe)).toBe(ALL_COMPONENT_TYPES[type]);
      expect(rendersWithoutWidgetHost(probe)).toBe(!isDataComponent(probe));
    }
  });
});

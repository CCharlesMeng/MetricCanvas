import type { Component } from '@metriccanvas/page/internal';

export type AuthoringClickAction = 'ignore' | 'passthrough_and_select' | 'intercept_and_select';

const AUTHORING_CHROME_SELECTOR =
  '.authoring-controls, .authoring-toolbar, .selection-actions, .hover-drag-handle';
const NAVIGATION_CONTROL_SELECTOR = 'a[href], [role="link"], [data-dashboard-back]';
const VIEW_CONTROL_SELECTOR = '[data-mc-view-control]';

interface ClosestTarget {
  closest: (selector: string) => unknown;
}

function isClosestTarget(target: EventTarget | null): target is EventTarget & ClosestTarget {
  return (
    typeof target === 'object' &&
    target !== null &&
    'closest' in target &&
    typeof (target as ClosestTarget).closest === 'function'
  );
}

/**
 * 编辑态点击分流：
 * 1. 创作条自身控件：放行给创作层，不重发选中意图；
 * 2. 导航/链接/返回按钮：拦截防误跳，仅选中所在组件；
 * 3. 引擎声明的页内视图控件（筛选、排序、列筛选、分页、Tab、展开等）：放行原生交互并捎带选中组件；
 * 4. 其余区域（标题、留白、数据单元格、仪表盘表盘等）：拦截并选中组件。
 */
export function classifyAuthoringClick(target: EventTarget | null): AuthoringClickAction {
  if (!isClosestTarget(target)) {
    return 'intercept_and_select';
  }
  if (target.closest(AUTHORING_CHROME_SELECTOR)) {
    return 'ignore';
  }
  if (target.closest(NAVIGATION_CONTROL_SELECTOR)) {
    return 'intercept_and_select';
  }
  if (target.closest(VIEW_CONTROL_SELECTOR)) {
    return 'passthrough_and_select';
  }
  return 'intercept_and_select';
}

/** 固定位于首分区首位的 IOC 页头不支持拖拽或上下移动。 */
export function isAuthoringMovableComponent(component: Pick<Component, 'type'>): boolean {
  return component.type !== 'iocHeader';
}

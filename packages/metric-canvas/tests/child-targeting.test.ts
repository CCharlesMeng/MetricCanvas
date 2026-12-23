import type { Component } from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import {
  describeSelectedChild,
  parentAuthoringLocator,
  routeAuthoringContainerClick,
  sameAuthoringLocator,
} from '../src/child-targeting';

interface FakeElement {
  attrs: Record<string, string>;
  parent: FakeElement | null;
  closest: (selector: string) => FakeElement | null;
  getAttribute: (name: string) => string | null;
  contains: (node: unknown) => boolean;
}

function makeFakeElement(
  attrs: Record<string, string>,
  parent: FakeElement | null = null,
): FakeElement {
  const el: FakeElement = {
    attrs,
    parent,
    getAttribute(name: string): string | null {
      return Object.hasOwn(attrs, name) ? attrs[name] : null;
    },
    closest(selector: string): FakeElement | null {
      const tokens = selector.split(',').map((s): string => s.trim());
      let cursor: FakeElement | null = el;
      while (cursor) {
        if (matchesAny(cursor, tokens)) {
          return cursor;
        }
        cursor = cursor.parent;
      }
      return null;
    },
    contains(node: unknown): boolean {
      let cursor = node as FakeElement | null;
      while (cursor) {
        if (cursor === el) {
          return true;
        }
        cursor = cursor.parent;
      }
      return false;
    },
  };
  return el;
}

function matchesAny(el: FakeElement, tokens: readonly string[]): boolean {
  for (const token of tokens) {
    if (token.startsWith('[') && token.endsWith(']')) {
      const attr = token.slice(1, -1);
      if (Object.hasOwn(el.attrs, attr)) {
        return true;
      }
    }
    if (token.startsWith('.') && el.attrs.class?.split(' ').includes(token.slice(1))) {
      return true;
    }
  }
  return false;
}

function withElementInstanceof<T>(run: () => T): T {
  const prevElement = globalThis.Element;
  const prevHTMLElement = globalThis.HTMLElement;
  class FakeBase {}
  const FakeCtor = FakeBase as unknown as typeof HTMLElement;
  Object.defineProperty(globalThis, 'Element', { value: FakeCtor, configurable: true });
  Object.defineProperty(globalThis, 'HTMLElement', { value: FakeCtor, configurable: true });
  try {
    return run();
  } finally {
    Object.defineProperty(globalThis, 'Element', { value: prevElement, configurable: true });
    Object.defineProperty(globalThis, 'HTMLElement', { value: prevHTMLElement, configurable: true });
  }
}

function attachProto(el: FakeElement): HTMLElement {
  Object.setPrototypeOf(el, globalThis.HTMLElement.prototype);
  return el as unknown as HTMLElement;
}

describe('metric-canvas/child-targeting', (): void => {
  const headerComponent = {
    id: 'main-header',
    type: 'iocHeader',
    layout: { span: 12 },
    props: {
      identity: { title: '经营总览' },
      components: [
        { id: 'ctrl-period', type: 'periodFilter', props: { label: '统计期间' } },
        { id: 'ctrl-biz', type: 'filterControl', props: { filterId: 'biz-line' } },
        { id: 'ctrl-key', type: 'keyOfficeFilter', props: { label: '重点国代' } },
      ],
    },
  } as unknown as Component;

  const compositeComponent = {
    id: 'comp-1',
    type: 'compositeCard',
    layout: { span: 12 },
    props: {
      title: '综合卡片',
      filterLayout: 'toolbar',
      components: [
        { id: 'fg-1', type: 'filterGroup', layout: { span: 6 }, props: { filterId: 'dim-a' } },
        { id: 'fg-2', type: 'filterGroup', layout: { span: 6 }, props: { filterId: 'dim-b' } },
        { id: 'kpi-1', type: 'metricCard', layout: { span: 6 }, props: { title: '指标一', rows: [] } },
        { id: 'kpi-2', type: 'metricCard', layout: { span: 6 }, props: { title: '指标二', rows: [] } },
      ],
    },
  } as unknown as Component;

  const tabComponent = {
    id: 'tabs-1',
    type: 'tabContainer',
    layout: { span: 12 },
    props: {
      title: '多视角',
      contentLayout: 'grid',
      tabs: [
        {
          id: 'tab-a',
          label: '总览',
          components: [{ id: 'tab-kpi', type: 'metricCard', layout: { span: 6 }, props: { title: '子卡', rows: [] } }],
        },
        {
          id: 'tab-b',
          label: '明细',
          components: [{ id: 'tab-txt', type: 'text', layout: { span: 12 }, props: { body: '内容' } }],
        },
      ],
    },
  } as unknown as Component;

  it('routes iocHeader filter clicks through 2-stage drill-in, Cmd+click direct drill-in, and 3rd-click passthrough', (): void => {
    withElementInstanceof((): void => {
      const cell = makeFakeElement({ 'data-component': 'sec-h/main-header' });
      const filterWrap = makeFakeElement({ 'data-ioc-filter': 'mtime', 'data-mc-view-control': '' }, cell);
      const innerBtn = makeFakeElement({}, filterWrap);
      attachProto(cell);
      attachProto(filterWrap);
      attachProto(innerBtn);

      // 1st click (parent unselected): intercepts and selects parent.
      const click1 = routeAuthoringContainerClick({
        eventTarget: innerBtn as unknown as EventTarget,
        cell: cell as unknown as HTMLElement,
        component: headerComponent,
        sectionId: 'sec-h',
      });
      expect(click1).toEqual({
        action: 'intercept_and_select',
        locator: { sectionId: 'sec-h', componentId: 'main-header' },
        changed: true,
      });

      // 2nd click (parent selected): intercepts and selects child control cleanly (no popover).
      const click2 = routeAuthoringContainerClick({
        eventTarget: innerBtn as unknown as EventTarget,
        cell: cell as unknown as HTMLElement,
        component: headerComponent,
        sectionId: 'sec-h',
        currentSelected: click1.locator,
      });
      expect(click2).toEqual({
        action: 'intercept_and_select',
        locator: {
          sectionId: 'sec-h',
          componentId: 'main-header',
          childPath: [{ kind: 'header-control', id: 'mtime' }],
        },
        changed: true,
      });

      // 3rd click (exact child already selected on view-control): passes through for native interaction!
      const click3 = routeAuthoringContainerClick({
        eventTarget: innerBtn as unknown as EventTarget,
        cell: cell as unknown as HTMLElement,
        component: headerComponent,
        sectionId: 'sec-h',
        currentSelected: click2.locator,
      });
      expect(click3).toEqual({
        action: 'passthrough_and_select',
        locator: click2.locator,
        changed: false,
      });

      // Cmd/Ctrl+click directly drills into child even when parent was unselected.
      const modClick = routeAuthoringContainerClick({
        eventTarget: innerBtn as unknown as EventTarget,
        cell: cell as unknown as HTMLElement,
        component: headerComponent,
        sectionId: 'sec-h',
        modifierKey: true,
      });
      expect(modClick).toEqual({
        action: 'intercept_and_select',
        locator: click2.locator,
        changed: true,
      });
    });
  });

  it('passes through tab button click on 2nd click so tabs switch while selecting', (): void => {
    withElementInstanceof((): void => {
      const cell = makeFakeElement({ 'data-component': 'sec-b/tabs-1' });
      const tabList = makeFakeElement({ 'data-mc-view-control': '' }, cell);
      const tabBtn = makeFakeElement({ 'data-tab-id': 'tab-b' }, tabList);
      attachProto(cell);
      attachProto(tabList);
      attachProto(tabBtn);

      const first = routeAuthoringContainerClick({
        eventTarget: tabBtn as unknown as EventTarget,
        cell: cell as unknown as HTMLElement,
        component: tabComponent,
        sectionId: 'sec-b',
      });
      expect(first.action).toBe('intercept_and_select');
      expect(first.locator).toEqual({ sectionId: 'sec-b', componentId: 'tabs-1' });

      const second = routeAuthoringContainerClick({
        eventTarget: tabBtn as unknown as EventTarget,
        cell: cell as unknown as HTMLElement,
        component: tabComponent,
        sectionId: 'sec-b',
        currentSelected: first.locator,
      });
      expect(second.action).toBe('passthrough_and_select');
      expect(second.locator).toEqual({
        sectionId: 'sec-b',
        componentId: 'tabs-1',
        childPath: [{ kind: 'tab', tabId: 'tab-b' }],
      });
    });
  });

  it('describes child metadata including toolbar group boundaries, resize capability, and parent fallback', (): void => {
    const toolbarInfo = describeSelectedChild('sec-b', compositeComponent, {
      kind: 'composite-child',
      id: 'fg-1',
    });
    expect(toolbarInfo).toMatchObject({
      index: 0,
      groupStart: 0,
      groupEnd: 2,
      movable: true,
      resizable: false,
      canDelete: true,
    });

    const bodyInfo = describeSelectedChild('sec-b', compositeComponent, {
      kind: 'composite-child',
      id: 'kpi-1',
    });
    expect(bodyInfo).toMatchObject({
      title: '指标一',
      index: 2,
      groupStart: 2,
      groupEnd: 4,
      movable: true,
      resizable: true,
      span: 6,
      columnCount: 12,
    });

    const tabChildInfo = describeSelectedChild('sec-b', tabComponent, {
      kind: 'tab-child',
      tabId: 'tab-a',
      id: 'tab-kpi',
    });
    expect(tabChildInfo).toMatchObject({
      title: '子卡',
      resizable: true,
      span: 6,
      canDelete: false,
      parentLocator: {
        sectionId: 'sec-b',
        componentId: 'tabs-1',
        childPath: [{ kind: 'tab', tabId: 'tab-a' }],
      },
    });
    expect(
      sameAuthoringLocator(
        parentAuthoringLocator({
          sectionId: 'sec-b',
          componentId: 'tabs-1',
          childPath: [{ kind: 'tab-child', tabId: 'tab-a', id: 'tab-kpi' }],
        }),
        tabChildInfo?.parentLocator,
      ),
    ).toBe(true);
  });
});

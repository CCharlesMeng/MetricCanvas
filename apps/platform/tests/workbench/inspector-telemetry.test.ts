import { describe, expect, it } from 'vitest';
import {
  canDeleteCollectionItem,
  canMoveCollectionItem,
  clampSelectionAfterMove,
  findCollectionItemIndex,
  type CollectionItemSummary,
} from '../../src/lib/workbench/editing/collection-editor-helpers';
import {
  createInspectorTelemetryTracker,
  IMMEDIATE_UNDO_WINDOW_MS,
  NOOP_INSPECTOR_TELEMETRY,
  type InspectorTelemetryEvent,
  type InspectorTelemetryPort,
} from '../../src/lib/workbench/editing/inspector-telemetry';

const ALLOWED_EVENT_KEYS = new Set([
  'kind',
  'componentType',
  'fieldKey',
  'elapsedMs',
  'timestamp',
]);

function createClock(initial = 1000): {
  now: () => number;
  advance: (ms: number) => void;
} {
  let current = initial;
  return {
    now: (): number => current,
    advance: (ms: number): void => {
      current += ms;
    },
  };
}

function createMemoryPort(): {
  port: InspectorTelemetryPort;
  events: InspectorTelemetryEvent[];
} {
  const events: InspectorTelemetryEvent[] = [];
  return {
    port: {
      record: (event: InspectorTelemetryEvent): void => {
        events.push(event);
      },
    },
    events,
  };
}

describe('侧边检查器可选脱敏反证端口', (): void => {
  it('默认使用 no-op 端口且零副作用执行全流程', (): void => {
    expect(Object.isFrozen(NOOP_INSPECTOR_TELEMETRY)).toBe(true);
    const tracker = createInspectorTelemetryTracker();
    expect((): void => {
      tracker.recordPanelOpen('barChart');
      tracker.recordEscape('json');
      tracker.recordFieldEdit('barChart', 'variant');
      tracker.recordUndo();
      tracker.recordPanelClose();
    }).not.toThrow();
  });

  it('打开面板后未提交任何编辑即转向 JSON 或 AI 时上报逃逸信号', (): void => {
    const clock = createClock(10_000);
    const { port, events } = createMemoryPort();
    const tracker = createInspectorTelemetryTracker(port, clock.now);

    tracker.recordPanelOpen('rankingCard');
    clock.advance(850);
    tracker.recordEscape('json');
    // 同一打开会话内重复触发同通道不重复计数
    clock.advance(200);
    tracker.recordEscape('json');

    tracker.recordPanelOpen('keyValuePanel');
    clock.advance(1200);
    tracker.recordEscape('ai');

    expect(events).toEqual([
      { kind: 'panel_open', componentType: 'rankingCard', timestamp: 10_000 },
      { kind: 'escape_to_json', componentType: 'rankingCard', elapsedMs: 850, timestamp: 10_850 },
      { kind: 'panel_open', componentType: 'keyValuePanel', timestamp: 11_050 },
      { kind: 'escape_to_ai', componentType: 'keyValuePanel', elapsedMs: 1200, timestamp: 12_250 },
    ]);
  });

  it('提交编辑后再打开 JSON/AI 或关闭面板后不再误报逃逸', (): void => {
    const clock = createClock(5000);
    const { port, events } = createMemoryPort();
    const tracker = createInspectorTelemetryTracker(port, clock.now);

    tracker.recordPanelOpen('table');
    clock.advance(300);
    tracker.recordFieldEdit('table', 'density');
    clock.advance(400);
    tracker.recordEscape('json');
    tracker.recordEscape('ai');

    // 重新打开未编辑面板后关闭，关闭后再打开 JSON 也不误报
    tracker.recordPanelOpen('barChart');
    tracker.recordPanelClose();
    clock.advance(200);
    tracker.recordEscape('json');

    expect(events).toEqual([
      { kind: 'panel_open', componentType: 'table', timestamp: 5000 },
      { kind: 'field_edit', componentType: 'table', fieldKey: 'density', timestamp: 5300 },
      { kind: 'panel_open', componentType: 'barChart', timestamp: 5700 },
    ]);
  });

  it('编辑后 5 秒内（含边界）撤回上报 immediate_undo 且不重复上报', (): void => {
    const clock = createClock(20_000);
    const { port, events } = createMemoryPort();
    const tracker = createInspectorTelemetryTracker(port, clock.now);

    tracker.recordFieldEdit('metricCard', 'layout');
    clock.advance(IMMEDIATE_UNDO_WINDOW_MS);
    tracker.recordUndo();
    // 消费后第二次撤回不再重复上报
    clock.advance(100);
    tracker.recordUndo();

    expect(events).toEqual([
      { kind: 'field_edit', componentType: 'metricCard', fieldKey: 'layout', timestamp: 20_000 },
      {
        kind: 'immediate_undo',
        componentType: 'metricCard',
        fieldKey: 'layout',
        elapsedMs: 5000,
        timestamp: 25_000,
      },
    ]);
  });

  it('超过 5 秒后撤回或无前置编辑时不上报 immediate_undo', (): void => {
    const clock = createClock(30_000);
    const { port, events } = createMemoryPort();
    const tracker = createInspectorTelemetryTracker(port, clock.now);

    tracker.recordUndo();
    tracker.recordFieldEdit('pieChart', 'ring');
    clock.advance(IMMEDIATE_UNDO_WINDOW_MS + 1);
    tracker.recordUndo();

    expect(events).toEqual([
      { kind: 'field_edit', componentType: 'pieChart', fieldKey: 'ring', timestamp: 30_000 },
    ]);
  });

  it('全部事件负载严格只含脱敏结构键，不携带业务文本或字段值', (): void => {
    const clock = createClock(40_000);
    const { port, events } = createMemoryPort();
    const tracker = createInspectorTelemetryTracker(port, clock.now);

    tracker.recordPanelOpen('filterGroup');
    clock.advance(100);
    tracker.recordEscape('json');
    clock.advance(100);
    tracker.recordFieldEdit('filterGroup', 'filterId');
    clock.advance(250);
    tracker.recordUndo();

    expect(events.length).toBe(4);
    for (const event of events) {
      for (const key of Object.keys(event)) {
        expect(ALLOWED_EVENT_KEYS.has(key)).toBe(true);
      }
      expect(typeof event.componentType).toBe('string');
      expect(typeof event.timestamp).toBe('number');
    }
  });
});

describe('声明式集合编辑骨架纯辅助函数', (): void => {
  it('正确判断首末边界、单元素与禁用排序标记', (): void => {
    const normal: CollectionItemSummary = { key: 'a', title: '列 A' };
    const locked: CollectionItemSummary = { key: 'b', title: '分组列 B', canReorder: false };

    expect(canMoveCollectionItem(normal, 0, 3, -1)).toBe(false);
    expect(canMoveCollectionItem(normal, 0, 3, 1)).toBe(true);
    expect(canMoveCollectionItem(normal, 1, 3, -1)).toBe(true);
    expect(canMoveCollectionItem(normal, 1, 3, 1)).toBe(true);
    expect(canMoveCollectionItem(normal, 2, 3, -1)).toBe(true);
    expect(canMoveCollectionItem(normal, 2, 3, 1)).toBe(false);

    expect(canMoveCollectionItem(normal, 0, 1, -1)).toBe(false);
    expect(canMoveCollectionItem(normal, 0, 1, 1)).toBe(false);
    expect(canMoveCollectionItem(normal, -1, 3, 1)).toBe(false);
    expect(canMoveCollectionItem(normal, 3, 3, -1)).toBe(false);

    expect(canMoveCollectionItem(locked, 1, 3, -1)).toBe(false);
    expect(canMoveCollectionItem(locked, 1, 3, 1)).toBe(false);
  });

  it('严格守住分组边界（如顶栏筛选区与内容区互不越界）', (): void => {
    const toolbarItem: CollectionItemSummary = {
      key: 'f1',
      title: '筛选器',
      groupStart: 0,
      groupEnd: 2,
    };
    const contentItem: CollectionItemSummary = {
      key: 'c1',
      title: '正文图表',
      groupStart: 2,
      groupEnd: 4,
    };
    const singleGroupItem: CollectionItemSummary = {
      key: 's1',
      title: '独项',
      groupStart: 1,
      groupEnd: 2,
    };

    expect(canMoveCollectionItem(toolbarItem, 0, 4, -1)).toBe(false);
    expect(canMoveCollectionItem(toolbarItem, 0, 4, 1)).toBe(true);
    expect(canMoveCollectionItem(toolbarItem, 1, 4, -1)).toBe(true);
    expect(canMoveCollectionItem(toolbarItem, 1, 4, 1)).toBe(false);

    expect(canMoveCollectionItem(contentItem, 2, 4, -1)).toBe(false);
    expect(canMoveCollectionItem(contentItem, 2, 4, 1)).toBe(true);
    expect(canMoveCollectionItem(contentItem, 3, 4, -1)).toBe(true);
    expect(canMoveCollectionItem(contentItem, 3, 4, 1)).toBe(false);

    expect(canMoveCollectionItem(singleGroupItem, 1, 4, -1)).toBe(false);
    expect(canMoveCollectionItem(singleGroupItem, 1, 4, 1)).toBe(false);
  });

  it('按 minItems 保护集合删除底线', (): void => {
    expect(canDeleteCollectionItem(0)).toBe(false);
    expect(canDeleteCollectionItem(1)).toBe(true);
    expect(canDeleteCollectionItem(1, 1)).toBe(false);
    expect(canDeleteCollectionItem(2, 1)).toBe(true);
    expect(canDeleteCollectionItem(2, 2)).toBe(false);
    expect(canDeleteCollectionItem(3, 2)).toBe(true);
    expect(canDeleteCollectionItem(1, -2)).toBe(true);
  });

  it('调序后正确跟随或夹紧当前选中索引', (): void => {
    expect(clampSelectionAfterMove(null, 0, 1, 3)).toBeNull();
    expect(clampSelectionAfterMove(0, 0, 1, 0)).toBeNull();

    // 移动当前选中项
    expect(clampSelectionAfterMove(0, 0, 2, 3)).toBe(2);
    expect(clampSelectionAfterMove(2, 2, 0, 3)).toBe(0);

    // 移动选中项之前的元素越过选中项
    expect(clampSelectionAfterMove(1, 0, 2, 3)).toBe(0);
    expect(clampSelectionAfterMove(2, 0, 2, 3)).toBe(1);

    // 移动选中项之后的元素到选中项之前
    expect(clampSelectionAfterMove(0, 2, 0, 3)).toBe(1);
    expect(clampSelectionAfterMove(1, 2, 0, 3)).toBe(2);

    // 移动不影响选中项位置，或越界输入安全夹紧
    expect(clampSelectionAfterMove(0, 1, 2, 3)).toBe(0);
    expect(clampSelectionAfterMove(5, 0, 0, 3)).toBe(2);
    expect(clampSelectionAfterMove(-1, 0, 9, 3)).toBe(0);
  });

  it('按 key 查找当前激活集合项索引', (): void => {
    const items: CollectionItemSummary[] = [
      { key: 'col-1', title: '区域' },
      { key: 'col-2', title: '销售额' },
    ];
    expect(findCollectionItemIndex(items, 'col-2')).toBe(1);
    expect(findCollectionItemIndex(items, 'missing')).toBe(-1);
    expect(findCollectionItemIndex(items, null)).toBe(-1);
    expect(findCollectionItemIndex(items, undefined)).toBe(-1);
  });
});

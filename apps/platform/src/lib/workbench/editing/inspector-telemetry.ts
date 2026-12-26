/**
 * 侧边检查器可选脱敏反证端口（ADR-0134 Phase 3，默认关闭）。
 * 严禁采集任何业务数据、标题原文或字段值，仅记录结构标识（componentType / fieldKey / kind / elapsedMs / timestamp）。
 */
export type InspectorTelemetryEventKind =
  | 'panel_open'
  | 'field_edit'
  | 'escape_to_json'
  | 'escape_to_ai'
  | 'immediate_undo';

export interface InspectorTelemetryEvent {
  readonly kind: InspectorTelemetryEventKind;
  readonly componentType: string;
  readonly fieldKey?: string;
  readonly elapsedMs?: number;
  readonly timestamp: number;
}

export interface InspectorTelemetryPort {
  record: (event: InspectorTelemetryEvent) => void;
}

export interface InspectorTelemetryTracker {
  recordPanelOpen: (componentType: string) => void;
  recordFieldEdit: (componentType: string, fieldKey: string) => void;
  recordEscape: (channel: 'json' | 'ai') => void;
  recordUndo: () => void;
  recordPanelClose: () => void;
}

export const IMMEDIATE_UNDO_WINDOW_MS = 5000;

export const NOOP_INSPECTOR_TELEMETRY: InspectorTelemetryPort = Object.freeze({
  record: (): void => {
    // 默认关闭：零副作用，平台不强依赖任何外部埋点服务。
  },
});

interface PanelSessionState {
  componentType: string;
  openedAt: number;
  editedSinceOpen: boolean;
  escapedChannels: Set<'json' | 'ai'>;
}

interface RecentEditState {
  componentType: string;
  fieldKey: string;
  timestamp: number;
}

export function createInspectorTelemetryTracker(
  port: InspectorTelemetryPort = NOOP_INSPECTOR_TELEMETRY,
  now: () => number = (): number => Date.now(),
): InspectorTelemetryTracker {
  let activeSession: PanelSessionState | null = null;
  let lastEdit: RecentEditState | null = null;

  function recordPanelOpen(componentType: string): void {
    const normalized = componentType.trim();
    if (!normalized) {
      return;
    }
    const timestamp = now();
    activeSession = {
      componentType: normalized,
      openedAt: timestamp,
      editedSinceOpen: false,
      escapedChannels: new Set<'json' | 'ai'>(),
    };
    port.record({
      kind: 'panel_open',
      componentType: normalized,
      timestamp,
    });
  }

  function recordFieldEdit(componentType: string, fieldKey: string): void {
    const normalizedComponent = componentType.trim();
    const normalizedField = fieldKey.trim();
    if (!normalizedComponent || !normalizedField) {
      return;
    }
    const timestamp = now();
    if (activeSession) {
      activeSession.editedSinceOpen = true;
    }
    lastEdit = {
      componentType: normalizedComponent,
      fieldKey: normalizedField,
      timestamp,
    };
    port.record({
      kind: 'field_edit',
      componentType: normalizedComponent,
      fieldKey: normalizedField,
      timestamp,
    });
  }

  function recordEscape(channel: 'json' | 'ai'): void {
    if (!activeSession || activeSession.editedSinceOpen) {
      return;
    }
    if (activeSession.escapedChannels.has(channel)) {
      return;
    }
    activeSession.escapedChannels.add(channel);
    const timestamp = now();
    const elapsedMs = Math.max(0, timestamp - activeSession.openedAt);
    port.record({
      kind: channel === 'json' ? 'escape_to_json' : 'escape_to_ai',
      componentType: activeSession.componentType,
      elapsedMs,
      timestamp,
    });
  }

  function recordUndo(): void {
    if (!lastEdit) {
      return;
    }
    const targetEdit = lastEdit;
    lastEdit = null;
    const timestamp = now();
    const elapsedMs = timestamp - targetEdit.timestamp;
    if (elapsedMs < 0 || elapsedMs > IMMEDIATE_UNDO_WINDOW_MS) {
      return;
    }
    port.record({
      kind: 'immediate_undo',
      componentType: targetEdit.componentType,
      fieldKey: targetEdit.fieldKey,
      elapsedMs,
      timestamp,
    });
  }

  function recordPanelClose(): void {
    activeSession = null;
  }

  return {
    recordPanelOpen,
    recordFieldEdit,
    recordEscape,
    recordUndo,
    recordPanelClose,
  };
}

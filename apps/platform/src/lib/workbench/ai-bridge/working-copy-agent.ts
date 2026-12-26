import { canonicalizeJson } from '@metriccanvas/page';
import type {
  DialogueAgentPort,
  DialoguePageRequest,
  DialoguePageInput,
} from '../../integration/contract';
import type { PageRevision } from '../../page-assets/contract';
import type { createAuthoringCoordinator } from '../session/authoring-coordinator';

import { repairQuestion, validateRepairPreview, type RepairPlan } from './repair-turn';

interface WorkingCopyAgent {
  startDataRepair: (plan: RepairPlan) => Promise<void>;
  snapshot: () => WorkingAgentState;
  subscribe: (listener: (value: WorkingAgentState) => void) => () => void;
  start: (question: string, intent?: DialoguePageRequest['intent']) => Promise<void>;
  applyPreview: (value: unknown) => Promise<void>;
  applyPage: (pageId: string) => Promise<void>;
  dispose: () => void;
}

type Coordinator = ReturnType<typeof createAuthoringCoordinator>;
type Lease = ReturnType<Coordinator['beginLanguage']>;
export interface WorkingAgentState {
  phase: 'idle' | 'preparing' | 'running' | 'completed' | 'failed' | 'unknown';
  message: string;
}
async function documentHash(documentJson: string | null): Promise<string | null> {
  if (documentJson === null) {
    return null;
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(documentJson));
  return Array.from(new Uint8Array(digest), (value): string =>
    value.toString(16).padStart(2, '0'),
  ).join('');
}

type Receipt = Awaited<ReturnType<DialogueAgentPort['send']>>;

function hasRepairPreview(
  result: Receipt,
  id: string,
): result is Receipt & { repairPreviewJson: string } {
  return (
    result.requestId === id &&
    result.status === 'completed' &&
    typeof result.repairPreviewJson === 'string'
  );
}

function failureMessage(error: unknown, sent: boolean, plan?: RepairPlan): string {
  if (plan && sent) {
    return '处理结果待核实，请先查看对话。';
  }
  return String(error);
}

async function applyRepair(
  plan: RepairPlan,
  lease: Lease,
  request: DialoguePageRequest,
  preview: string,
): Promise<void> {
  if (!plan.current() || !lease.current()) {
    throw Error('修复回执已过期。');
  }
  if (!request.input.documentJson || !request.dataErrors) {
    throw Error('修复回执已过期。');
  }
  validateRepairPreview(request.input.documentJson, preview, request.dataErrors);
  await lease.applyDocument(preview);
}

interface WorkingCopyAgentOptions {
  coordinator: Coordinator;
  port: DialogueAgentPort;
  sessionId: string;
  flushInput: () => void;
  beforeStart?: () => Promise<void>;
  readPage: (pageId: string, signal: AbortSignal) => Promise<PageRevision>;
}

interface ActiveTurn {
  lease: Lease;
  controller: AbortController;
  requestId: string;
  repair?: boolean;
}

class WorkingCopyAgentController {
  private readonly options: WorkingCopyAgentOptions;
  private state: WorkingAgentState = { phase: 'idle', message: '' };
  private disposed = false;
  private starting = false;
  private active: ActiveTurn | null = null;
  private updates: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<(value: WorkingAgentState) => void>();

  constructor(options: WorkingCopyAgentOptions) {
    this.options = options;
  }

  private emit(phase: WorkingAgentState['phase'], message: string): void {
    this.state = { phase, message };
    for (const listener of this.listeners) {
      listener({ ...this.state });
    }
  }

  private finish(): void {
    this.active?.lease.release();
    this.active = null;
  }

  private async inputOf(lease: Lease): Promise<DialoguePageInput> {
    const documentJson = lease.input ? canonicalizeJson(lease.input) : null;
    return {
      pageId: lease.input ? String(lease.input.id) : null,
      documentJson,
      documentSha256: await documentHash(documentJson),
      persistedRef: lease.base,
    };
  }

  private settle(
    result: Awaited<ReturnType<DialogueAgentPort['send']>>,
    requestId: string,
    lease: Lease,
  ): void {
    if (!lease.current()) {
      this.emit('failed', '页面身份或工作副本已变化，本轮回执未应用。');
      this.finish();
      return;
    }
    if (result.requestId !== requestId) {
      throw Error('云宝轮次回执不匹配。');
    }
    if (result.status === 'unknown') {
      this.emit('unknown', result.message ?? '本轮结果待核实，工作副本已保留。');
      return;
    }
    this.emit(
      result.status,
      result.message ??
        (result.status === 'completed' ? '本轮处理完成。' : '本轮未完成，工作副本已保留。'),
    );
    this.finish();
  }

  private async send(
    question: string,
    intent: DialoguePageRequest['intent'],
    plan?: RepairPlan,
  ): Promise<void> {
    const preparing = this.options.coordinator.beginPreparation();
    let sent = false;
    try {
      preparing.flush(this.options.flushInput);
      await preparing.protectWorkingCopy();
      const lease = preparing.acquire(undefined, true);
      const controller = new AbortController();
      const requestId = crypto.randomUUID();
      this.active = { lease, controller, requestId, repair: !!plan };
      this.updates = Promise.resolve();
      const input = await this.inputOf(lease);
      if (this.disposed) {
        return;
      }
      if (!lease.current()) {
        throw Error('创作输入冻结期间工作范围已变化。');
      }
      const request: DialoguePageRequest = {
        requestId,
        sessionId: this.options.sessionId,
        intent,
        question,
        input,
      };
      this.emit('running', '云宝正在处理当前页面，编辑已暂时锁定。');
      const outbound = plan
        ? { ...request, dataErrors: plan.build(request, this.options.port) }
        : request;
      sent = true;
      const result = await this.options.port.send(outbound, controller.signal);
      await this.updates;
      if (this.disposed || !this.active || this.active.requestId !== requestId) {
        return;
      }
      if (plan && hasRepairPreview(result, requestId)) {
        sent = false;
        await applyRepair(plan, lease, outbound, result.repairPreviewJson);
        if (this.disposed) {
          return;
        }
      }
      this.settle(result, requestId, lease);
    } catch (error) {
      if (!this.disposed) {
        this.emit(sent ? 'unknown' : 'failed', failureMessage(error, sent, plan));
        if (!sent) {
          this.finish();
        }
      }
    } finally {
      preparing.release();
    }
  }

  start = async (
    question: string,
    intent: DialoguePageRequest['intent'] = 'adjust',
    plan?: RepairPlan,
  ): Promise<void> => {
    if (this.disposed || this.starting || this.active) {
      return;
    }
    if (!question.trim()) {
      return;
    }
    this.starting = true;
    try {
      await this.options.beforeStart?.();
      if (!this.disposed) {
        this.emit('preparing', '正在收齐前端最新修改。');
        await this.send(question, intent, plan);
      }
    } catch (error) {
      if (!this.disposed) {
        this.emit('failed', String(error));
      }
    } finally {
      this.starting = false;
    }
  };

  snapshot = (): WorkingAgentState => ({ ...this.state });

  subscribe = (listener: (value: WorkingAgentState) => void): (() => void) => {
    this.listeners.add(listener);
    listener({ ...this.state });
    return (): void => {
      this.listeners.delete(listener);
    };
  };

  startDataRepair = (plan: RepairPlan): Promise<void> => this.start(repairQuestion, 'adjust', plan);

  applyPreview = (value: unknown): Promise<void> => {
    const turn = this.active;
    if (!turn || turn.repair) {
      return Promise.reject(Error('页面通知不属于正在执行的云宝轮次。'));
    }
    this.updates = this.updates.then((): Promise<void> => {
      if (this.active !== turn || this.disposed) {
        throw Error('页面通知已过期。');
      }
      return turn.lease.applyDocument(value);
    });
    return this.updates;
  };

  applyPage = (pageId: string): Promise<void> => {
    const turn = this.active;
    if (!turn || turn.repair) {
      return Promise.reject(Error('页面通知不属于正在执行的云宝轮次。'));
    }
    this.updates = this.updates.then(async (): Promise<void> => {
      const revision = await this.options.readPage(pageId, turn.controller.signal);
      if (this.active !== turn || this.disposed) {
        throw Error('页面通知已过期。');
      }
      await turn.lease.applyRevision(revision);
    });
    return this.updates;
  };

  dispose = (): void => {
    this.disposed = true;
    this.active?.controller.abort();
    this.finish();
    this.listeners.clear();
  };
}

/** Coordinates frontend state; the injected cloud Adapter owns Agent execution and delivery. */
export function createWorkingCopyAgent(options: WorkingCopyAgentOptions): WorkingCopyAgent {
  const controller = new WorkingCopyAgentController(options);
  return {
    snapshot: controller.snapshot,
    subscribe: controller.subscribe,
    start: controller.start,
    startDataRepair: controller.startDataRepair,
    applyPreview: controller.applyPreview,
    applyPage: controller.applyPage,
    dispose: controller.dispose,
  };
}

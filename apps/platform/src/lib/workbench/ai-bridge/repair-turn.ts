import type { DataInspector } from '@metriccanvas/engine';
import { canonicalizeJson, type PageDocument } from '@metriccanvas/page';
import type {
  DialogueAgentPort,
  DialoguePageRequest,
  RepairIssue,
} from '../../integration/contract';
import { bytes, concise, issueOf, repairTargets, type RepairTarget } from './repair-evidence';

export const repairQuestion =
  '请检查所选数据源的取数失败。确认有等价修法后只修改当前工作副本，并按原条件复验。无法确认时说明原因，不要保存或发布。';
const stale = '页面或取数现场已变化，请重新检查。';
const denied = '完整现场不可用或未获授权，请使用精简发送。';

export interface RepairContext {
  reader: DataInspector;
  document: PageDocument;
  port: DialogueAgentPort;
  sessionId: string;
}
export interface RepairPlan {
  build: (request: DialoguePageRequest, port: DialogueAgentPort) => readonly RepairIssue[];
  current: () => boolean;
}

interface Bodies {
  request: string;
  response: string;
  expires: number;
}
const bodies = new WeakMap<object, Bodies>();
const lifetimeMs = 5 * 60 * 1000;

function expire(ref: WeakRef<object>): void {
  const token = ref.deref();
  if (token) {
    bodies.delete(token);
  }
}

export function remainingTime(token: object): number {
  return Math.max(0, (bodies.get(token)?.expires ?? 0) - Date.now());
}

export function fullEnabled(port?: DialogueAgentPort): boolean {
  return (
    port?.supportsDataRepair === true &&
    port.repairEvidence === 'authorized-body' &&
    typeof port.allowRepairBody === 'function' &&
    Number.isSafeInteger(port.maxChatRequestBytes) &&
    Number(port.maxChatRequestBytes) > 0
  );
}

export function captureBody(
  token: object,
  request: string,
  response: unknown,
  limit: number,
): void {
  bodies.delete(token);
  const content = JSON.stringify(response);
  if (!content || request.length + content.length > limit) {
    return;
  }
  const combined = request + content;
  const exceedsByteLimit = new TextEncoder().encode(combined).byteLength > limit;
  const hasSecretKey =
    /"(?:authorization|cookie|set-cookie|cftk|(?:access[_-]?|refresh[_-]?|auth[_-]?)?token|password|secret|api[_-]?key)"\s*:/i.test(
      combined,
    );
  if (exceedsByteLimit || hasSecretKey) {
    return;
  }
  bodies.set(token, { request, response: content, expires: Date.now() + lifetimeMs });
  setTimeout(expire, lifetimeMs, new WeakRef(token));
}

export function complete(ctx: RepairContext, target: RepairTarget): RepairIssue {
  const { port, sessionId, document } = ctx;
  const captured = bodies.get(target.token);
  if (!fullEnabled(port) || !captured || captured.expires <= Date.now()) {
    throw Error(denied);
  }
  if (target.fact?.dispatch !== 'responded' || target.fact.shape?.resultIndex !== 0) {
    throw Error(denied);
  }
  const issue = issueOf(target, 0);
  const evidence = issue.evidence;
  if (!evidence) {
    throw Error(denied);
  }
  let allowed = false;
  try {
    allowed =
      port.allowRepairBody?.({
        sessionId,
        pageId: document.id,
        dataSourceId: issue.dataSourceId,
        request: JSON.parse(captured.request),
        response: JSON.parse(captured.response),
      }) === true;
  } catch {
    throw Error(denied);
  }
  if (!allowed) {
    throw Error(denied);
  }
  return {
    ...issue,
    evidence: {
      ...evidence,
      request: { state: 'complete', body: JSON.parse(captured.request) },
      response: {
        state: 'complete',
        httpStatus: target.fact.httpStatus,
        body: JSON.parse(captured.response),
      },
    },
  };
}

function resolveTargets(ctx: RepairContext, chosen: Map<string, object>): RepairTarget[] {
  const targets = repairTargets(ctx.reader, ctx.document.id);
  if (!chosen.size) {
    throw Error(stale);
  }
  return Array.from(chosen, ([id, token]): RepairTarget => {
    const target = targets.get(id);
    if (!target || token !== target.token) {
      throw Error(stale);
    }
    if (
      !Object.hasOwn(ctx.document.dataSources, id) ||
      ctx.document.dataSources[id].source.type !== 'query'
    ) {
      throw Error(stale);
    }
    return target;
  });
}

export function createRepairPlan(
  ctx: RepairContext,
  read: () => RepairContext | undefined,
  chosen: Map<string, object>,
  confirmed?: string,
): RepairPlan {
  const documentJson = canonicalizeJson(ctx.document);
  const current = (): boolean => {
    const live = read();
    return (
      live?.reader === ctx.reader &&
      live.port === ctx.port &&
      live.sessionId === ctx.sessionId &&
      live.port.supportsDataRepair === true &&
      canonicalizeJson(live.document) === documentJson &&
      [...chosen].every(([id, token]): boolean => live.reader.issueToken?.(id) === token)
    );
  };
  return {
    current,
    build(request, port): readonly RepairIssue[] {
      if (!current() || ctx.port !== port || ctx.sessionId !== request.sessionId) {
        throw Error(stale);
      }
      if (request.input.documentJson !== documentJson || request.input.pageId !== ctx.document.id) {
        throw Error(stale);
      }
      const targets = resolveTargets(ctx, chosen);
      const issues =
        confirmed === undefined
          ? concise(targets, !!port.repairEvidence)
          : [complete(ctx, targets[0])];
      if (confirmed !== undefined && (chosen.size !== 1 || JSON.stringify(issues) !== confirmed)) {
        throw Error(stale);
      }
      if (
        port.maxChatRequestBytes !== undefined &&
        bytes({ ...request, dataErrors: issues }) > port.maxChatRequestBytes
      ) {
        throw Error('本轮超过会话大小限制，未发送。请减少所选项或使用精简发送。');
      }
      return issues;
    },
  };
}

function protectedDocument(json: string, issues: readonly RepairIssue[]): string {
  const document: PageDocument = JSON.parse(json);
  for (const { dataSourceId } of issues) {
    const entry = document.dataSources[dataSourceId];
    if (entry?.source.type !== 'query') {
      throw Error(stale);
    }
    const query = entry.source.query;
    delete query.body;
    delete query.filterBindings;
    delete query.paramBindings;
    for (const field of Object.values(entry.fields)) {
      Reflect.deleteProperty(field, 'queryField');
    }
  }
  return canonicalizeJson(document);
}

export function validateRepairPreview(
  input: string,
  preview: string,
  issues: readonly RepairIssue[],
): void {
  if (protectedDocument(input, issues) !== protectedDocument(preview, issues)) {
    throw Error('修复超出所选查询和字段映射范围，已拒绝应用。');
  }
}

import type { DialogueAgentPort } from '../integration/contract';

interface DialogueSessions {
  open: (sessionId: string | null, openingKey: string) => Promise<string>;
  dispose: () => void;
}

export function sessionIdOf(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    throw Error('云宝会话 ID 无效。');
  }
  if (value.length > 512 || /[\x00-\x1f\x7f]/.test(value)) {
    throw Error('云宝会话 ID 无效。');
  }
  return value;
}

const MAX_RESTORED_SESSIONS = 128;

function rememberRestoredSession(
  restored: Set<string>,
  openedFrom: Map<string, string>,
  pending: Map<string, Promise<string>>,
  id: string,
): void {
  restored.delete(id);
  restored.add(id);
  while (restored.size > MAX_RESTORED_SESSIONS) {
    const oldest = restored.values().next().value;
    if (oldest === undefined) {
      break;
    }
    restored.delete(oldest);
    const creationKey = openedFrom.get(oldest);
    if (creationKey) {
      pending.delete(creationKey);
      openedFrom.delete(oldest);
    }
  }
}

/** Reuse pending creation across route effects; only the returned cloud ID becomes identity. */
export function createDialogueSessions(port: DialogueAgentPort): DialogueSessions {
  const pending = new Map<string, Promise<string>>();
  const openedFrom = new Map<string, string>();
  const restored = new Set<string>();
  const controller = new AbortController();
  return {
    async open(sessionId: string | null, openingKey: string): Promise<string> {
      controller.signal.throwIfAborted();
      if (sessionId && restored.has(sessionId)) {
        // Acknowledging the URL clears its creation cache; deleting that ID later creates anew.
        const creationKey = openedFrom.get(sessionId);
        if (creationKey) {
          pending.delete(creationKey);
        }
        openedFrom.delete(sessionId);
        rememberRestoredSession(restored, openedFrom, pending, sessionId);
        return sessionId;
      }
      const key = sessionId ? `restore:${sessionId}` : `create:${openingKey}`;
      const existing = pending.get(key);
      if (existing) {
        return existing;
      }
      const promise = port
        .openSession(sessionId ? { sessionId: sessionIdOf(sessionId) } : {}, controller.signal)
        .then((result): string => {
          controller.signal.throwIfAborted();
          const id = sessionIdOf(result.sessionId);
          if (sessionId && id !== sessionId) {
            throw Error('恢复的云宝会话与地址不一致。');
          }
          rememberRestoredSession(restored, openedFrom, pending, id);
          if (sessionId) {
            pending.delete(key);
          } else {
            openedFrom.set(id, key);
          }
          return id;
        });
      pending.set(key, promise);
      try {
        return await promise;
      } catch (error) {
        if (pending.get(key) === promise) {
          pending.delete(key);
        }
        throw error;
      }
    },
    dispose(): void {
      controller.abort();
      restored.clear();
      openedFrom.clear();
      pending.clear();
    },
  };
}

/** Durable, identity-scoped snapshots. Credentials are not part of this contract. */
export interface StorageScope {
  actorId: string;
  workspaceId: string;
  pageId: string;
  resourceId?: string;
  channel?: 'management';
  serviceTarget?: string;
  taskId?: string;
}
export interface StoredRecord<T> {
  version: number;
  value: T;
}
export interface AuthoringStorage<T> {
  read: (scope: StorageScope) => Promise<StoredRecord<T> | null>;
  write: (scope: StorageScope, expectedVersion: number, value: T) => Promise<number>;
  remove?: (scope: StorageScope) => Promise<void>;
}
export class AuthoringStorageConflict extends Error {
  constructor() {
    super('其他窗口或先前工作已更新本地记录，已暂停同步并保留当前内容。');
    this.name = 'AuthoringStorageConflict';
  }
}
const keyPartsOf = (scope: StorageScope): string[] => [
  scope.actorId,
  scope.workspaceId,
  scope.pageId,
  ...(scope.resourceId ? [scope.resourceId] : []),
  ...(scope.channel ? [scope.channel] : []),
  ...(scope.serviceTarget ? [scope.serviceTarget] : []),
  ...(scope.taskId ? [scope.taskId] : []),
];
const keyOf = (scope: StorageScope): string => JSON.stringify(keyPartsOf(scope));
function isTaskScopedDraftKey(rawKey: unknown, prefix: readonly string[]): boolean {
  if (typeof rawKey !== 'string') {
    return false;
  }
  try {
    const parsed = JSON.parse(rawKey) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== prefix.length + 1) {
      return false;
    }
    return prefix.every((part, index): boolean => parsed[index] === part);
  } catch {
    return false;
  }
}
function openAuthoringDatabase(factory?: IDBFactory): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject): void => {
    const source = factory ?? globalThis.indexedDB;
    if (!source) {
      throw new Error('浏览器未提供创作存储能力。');
    }
    const request = source.open('metriccanvas-authoring', 1);
    request.onupgradeneeded = (): IDBObjectStore => request.result.createObjectStore('work');
    request.onsuccess = (): void => {
      const db = request.result;
      db.onversionchange = (): void => {
        db.close();
      };
      resolve(db);
    };
    request.onerror = (): void => {
      reject(request.error);
    };
    request.onblocked = (): void => {
      reject(new Error('浏览器创作存储升级被其他窗口阻塞。'));
    };
  });
}

function readStoredRecord<T>(
  db: IDBDatabase,
  scope: StorageScope,
): Promise<StoredRecord<T> | null> {
  return new Promise((resolve, reject): void => {
    const tx = db.transaction('work', 'readonly');
    const request = tx.objectStore('work').get(keyOf(scope));
    tx.oncomplete = (): void => {
      db.close();
      resolve(request.result ?? null);
    };
    tx.onabort = (): void => {
      db.close();
      reject(tx.error ?? new Error('浏览器读取失败。'));
    };
    tx.onerror = (): void => {
      db.close();
      reject(tx.error ?? request.error);
    };
  });
}

function writeStoredRecord<T>(
  db: IDBDatabase,
  scope: StorageScope,
  expectedVersion: number,
  value: T,
): Promise<number> {
  return new Promise((resolve, reject): void => {
    const tx = db.transaction('work', 'readwrite');
    const store = tx.objectStore('work');
    const request = store.get(keyOf(scope));
    let conflict = false;
    request.onsuccess = (): void => {
      const record = request.result as StoredRecord<T> | undefined;
      if ((record?.version ?? 0) !== expectedVersion) {
        conflict = true;
        tx.abort();
        return;
      }
      store.put({ version: expectedVersion + 1, value }, keyOf(scope));
    };
    tx.oncomplete = (): void => {
      db.close();
      resolve(expectedVersion + 1);
    };
    tx.onabort = (): void => {
      db.close();
      reject(
        conflict ? new AuthoringStorageConflict() : (tx.error ?? new Error('浏览器保护失败。')),
      );
    };
    tx.onerror = (): void => {
      db.close();
      reject(tx.error ?? request.error);
    };
  });
}

function removeStoredRecord(db: IDBDatabase, scope: StorageScope): Promise<void> {
  return new Promise((resolve, reject): void => {
    const tx = db.transaction('work', 'readwrite');
    const store = tx.objectStore('work');
    store.delete(keyOf(scope));
    const shouldPruneTaskDrafts = !scope.taskId && !scope.channel && Boolean(scope.resourceId);
    if (shouldPruneTaskDrafts && typeof store.getAllKeys === 'function') {
      const prefix = keyPartsOf(scope);
      const keysRequest = store.getAllKeys();
      keysRequest.onsuccess = (): void => {
        for (const key of keysRequest.result) {
          if (isTaskScopedDraftKey(key, prefix)) {
            store.delete(key);
          }
        }
      };
    }
    tx.oncomplete = (): void => {
      db.close();
      resolve();
    };
    tx.onabort = (): void => {
      db.close();
      reject(tx.error ?? new Error('浏览器清理失败。'));
    };
    tx.onerror = (): void => {
      db.close();
      reject(tx.error ?? new Error('浏览器清理失败。'));
    };
  });
}

export function createIndexedAuthoringStorage<T>(factory?: IDBFactory): AuthoringStorage<T> {
  return {
    async read(scope): Promise<StoredRecord<T> | null> {
      const db = await openAuthoringDatabase(factory);
      return readStoredRecord<T>(db, scope);
    },
    async write(scope, expectedVersion, value): Promise<number> {
      const db = await openAuthoringDatabase(factory);
      return writeStoredRecord(db, scope, expectedVersion, value);
    },
    async remove(scope): Promise<void> {
      const db = await openAuthoringDatabase(factory);
      return removeStoredRecord(db, scope);
    },
  };
}

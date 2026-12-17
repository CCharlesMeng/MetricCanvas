import { normalizePageDocument } from '@metriccanvas/page';
import type { SavedDraft } from '../../dialogue/port';
import type { PageRevision } from '../../page-assets/contract';
import {
  createCanvasAuthoringDraft,
  projectCanvasDraft,
  type CanvasAuthoringDraft,
} from '../editing/document-edit';
import type { AuthoringPort, AuthoringSnapshot, DraftRef, SaveOutcome } from './coordinator-helpers';
import type { StoredRecord } from './authoring-storage';
import type { DurableAuthoringState, createAuthoringSync } from './authoring-sync';
import { refOf, sameCanonicalJson } from './coordinator-helpers';

export interface CoordinatorLeaseHost {
  readonly port: AuthoringPort;
  readonly manualSave: boolean | null;
  readonly disposed: boolean;
  readonly state: AuthoringSnapshot;
  readonly sync: ReturnType<typeof createAuthoringSync> | null;
  readonly hasSyncConfig: boolean;
  readonly retainDimensionValues: boolean;
  readonly languageLease: symbol | null;
  readonly preparation: symbol | null;
  identity: () => { actorId: string; workspaceId: string };
  identityKey: () => string;
  scope: () => string;
  recoveryLocked: () => boolean;
  languageBlocked: () => boolean;
  setOwnerToCurrentIdentity: () => void;
  setFlushing: (value: boolean) => void;
  setLanguageLease: (token: symbol | null) => void;
  setPreparation: (token: symbol | null) => void;
  patchState: (patch: Partial<AuthoringSnapshot>) => void;
  emit: () => void;
  change: (draft: CanvasAuthoringDraft) => void;
  adoptLoadedRevision: (revision: PageRevision, pageId: string) => void;
  attachSync: (
    prepared?: StoredRecord<DurableAuthoringState> | null,
    incoming?: boolean,
    receipt?: PageRevision,
    undoDraft?: CanvasAuthoringDraft,
  ) => Promise<void>;
  acceptSavedDraft: (draft: SavedDraft, lease?: symbol, newPage?: boolean) => boolean;
  save: (preparationPermit?: symbol) => Promise<SaveOutcome | null>;
  beginLanguage: (newPageId?: string, workingCopy?: boolean) => LanguageLease;
}

export interface LanguageLease {
  identity: { actorId: string; workspaceId: string };
  base: DraftRef | null;
  retainDimensionValues: boolean;
  input: Record<string, unknown> | null;
  current: () => boolean;
  accept: (draft: SavedDraft) => boolean;
  applyDocument: (value: unknown) => Promise<void>;
  applyRevision: (revision: PageRevision) => Promise<void>;
  release: () => void;
}

export interface PreparationLease {
  current: () => boolean;
  flush: (callback: () => void) => void;
  synchronize: () => Promise<void>;
  protectWorkingCopy: () => Promise<{ document: Record<string, unknown> | null; ref: DraftRef | null }>;
  rebaseTitle: (revision: PageRevision, title: string) => Promise<void>;
  latest: (signal: AbortSignal) => Promise<PageRevision>;
  adoptLatest: (revision: PageRevision) => Promise<void>;
  acquire: (newPageId?: string, workingCopy?: boolean) => LanguageLease;
  release: () => void;
}

class LanguageLeaseController {
  private readonly host: CoordinatorLeaseHost;
  private readonly token: symbol;
  private readonly newPageId: string | null;
  private readonly workingCopy: boolean;
  private expected: string;

  constructor(
    host: CoordinatorLeaseHost,
    token: symbol,
    newPageId: string | null,
    workingCopy: boolean,
  ) {
    this.host = host;
    this.token = token;
    this.newPageId = newPageId;
    this.workingCopy = workingCopy;
    this.expected = host.scope();
  }

  current(): boolean {
    return (
      !this.host.disposed && this.host.languageLease === this.token && this.host.scope() === this.expected
    );
  }

  accept(draft: SavedDraft): boolean {
    if (!this.current()) {
      return false;
    }
    if (this.newPageId && draft.ref.pageId !== this.newPageId) {
      return false;
    }
    return this.host.acceptSavedDraft(draft, this.token, !!this.newPageId);
  }

  async applyDocument(value: unknown): Promise<void> {
    if (!this.workingCopy || !this.current()) {
      throw Error('本轮页面更新已过期。');
    }
    const raw: unknown = typeof value === 'string' ? JSON.parse(value) : value;
    const parsed = createCanvasAuthoringDraft(raw);
    if (!parsed.ok) {
      throw Error(parsed.message);
    }
    if (this.host.state.draft && parsed.draft.pageDocument.id !== this.host.state.draft.pageDocument.id) {
      throw Error('本轮页面身份不匹配。');
    }
    this.host.setOwnerToCurrentIdentity();
    this.host.change(parsed.draft);
    this.host.patchState({ dirty: true });
    this.expected = this.host.scope();
    this.host.emit();
    if (!this.host.sync && this.host.hasSyncConfig) {
      await this.host.attachSync();
    }
    if (this.host.sync) {
      await this.host.sync.enqueue(
        parsed.draft,
        'Agent 组件更新工作副本',
        this.host.retainDimensionValues,
        { forceOperation: true },
      );
    }
    this.expected = this.host.scope();
  }

  async applyRevision(revision: PageRevision): Promise<void> {
    if (!this.workingCopy || !this.current()) {
      throw Error('本轮页面更新已过期。');
    }
    const pageId = String(this.host.state.draft?.pageDocument.id ?? revision.pageId);
    this.host.adoptLoadedRevision(revision, pageId);
    this.expected = this.host.scope();
    await this.host.attachSync(undefined, true, revision);
    this.expected = this.host.scope();
    this.host.emit();
  }

  release(): void {
    if (this.host.languageLease !== this.token) {
      return;
    }
    this.host.setLanguageLease(null);
    this.host.patchState({ languageLocked: this.host.recoveryLocked() });
    this.host.emit();
  }
}

export function createLanguageLease(
  host: CoordinatorLeaseHost,
  token: symbol,
  identity: { actorId: string; workspaceId: string },
  newPageId?: string,
  workingCopy = false,
): LanguageLease {
  const controller = new LanguageLeaseController(host, token, newPageId ?? null, workingCopy);
  return {
    identity: { ...identity },
    base: host.state.ref ? structuredClone(host.state.ref) : null,
    retainDimensionValues: host.retainDimensionValues,
    input: host.state.draft ? structuredClone(host.state.draft.pageDocument) : null,
    current: (): boolean => controller.current(),
    accept: (draft: SavedDraft): boolean => controller.accept(draft),
    applyDocument: (value: unknown): Promise<void> => controller.applyDocument(value),
    applyRevision: (revision: PageRevision): Promise<void> => controller.applyRevision(revision),
    release: (): void => controller.release(),
  };
}

class PreparationLeaseController {
  private readonly host: CoordinatorLeaseHost;
  private readonly token: symbol;
  private readonly identity: string;

  constructor(host: CoordinatorLeaseHost, token: symbol, identity: string) {
    this.host = host;
    this.token = token;
    this.identity = identity;
  }

  current(): boolean {
    return (
      !this.host.disposed &&
      this.host.preparation === this.token &&
      this.host.identityKey() === this.identity
    );
  }

  flush(callback: () => void): void {
    if (!this.current()) {
      throw Error('工作范围已变化。');
    }
    this.host.setFlushing(true);
    try {
      callback();
    } finally {
      this.host.setFlushing(false);
    }
  }

  async synchronize(): Promise<void> {
    if (!this.current()) {
      throw Error('工作范围已变化。');
    }
    if (this.host.manualSave && this.host.state.dirty) {
      throw Error('人工修改尚未明确保存，请保存或取消本次 AI 修改。');
    }
    if (this.host.sync) {
      await this.host.sync.retry();
      return;
    }
    if (this.host.state.dirty) {
      // The private preparation token alone may drain the existing manual draft.
      await this.host.save(this.token);
    }
  }

  async protectWorkingCopy(): Promise<{
    document: Record<string, unknown> | null;
    ref: DraftRef | null;
  }> {
    if (!this.current()) {
      throw Error('工作范围已变化。');
    }
    if (this.host.sync && !(await this.host.sync.protect())) {
      throw Error('前端工作副本保护失败。');
    }
    if (!this.current() || this.host.languageBlocked()) {
      throw Error('当前工作副本不可用。');
    }
    return {
      document: this.host.state.draft ? structuredClone(this.host.state.draft.pageDocument) : null,
      ref: this.host.state.ref ? structuredClone(this.host.state.ref) : null,
    };
  }

  async rebaseTitle(revision: PageRevision, title: string): Promise<void> {
    if (!this.current() || !this.host.state.draft) {
      throw Error('工作范围已变化。');
    }
    if (revision.pageId !== this.host.state.draft.pageDocument.id) {
      throw Error('标题回执页面不匹配。');
    }
    const parsed = projectCanvasDraft({
      ...this.host.state.draft.canvasDocument,
      meta: { ...(this.host.state.draft.canvasDocument.meta as object), title },
    });
    if (!parsed.ok) {
      throw Error(parsed.message);
    }
    const ref = refOf(revision);
    if (this.host.sync) {
      await this.host.sync.rebase(revision, parsed.draft);
    }
    this.host.change(parsed.draft);
    this.host.patchState({
      ref,
      dirty: !sameCanonicalJson(parsed.draft.pageDocument, revision.document),
    });
    this.host.emit();
  }

  async latest(signal: AbortSignal): Promise<PageRevision> {
    if (!this.current() || this.host.languageBlocked() || this.host.state.dirty) {
      throw Error('当前工作尚未同步。');
    }
    if (!this.host.port.capabilities.latestRead && !this.host.port.assets) {
      throw Error('CAPABILITY_UNAVAILABLE：当前页面读取尚未接通。');
    }
    const pageId = this.host.state.ref?.pageId;
    if (!pageId) {
      throw Error('必须明确新建或打开已有页面。');
    }
    const revision = await this.host.port.getLatest(pageId, signal, this.host.state.ref?.resourceId);
    const scopeChanged =
      signal.aborted ||
      !this.current() ||
      revision.pageId !== pageId ||
      revision.document.id !== pageId ||
      revision.resourceId !== this.host.state.ref?.resourceId;
    if (scopeChanged) {
      throw Error('RESPONSE_MISMATCH：最新页面范围已变化。');
    }
    refOf(revision);
    if (!normalizePageDocument(revision.document).ok) {
      throw Error('最新页面校验失败。');
    }
    return structuredClone(revision);
  }

  async adoptLatest(revision: PageRevision): Promise<void> {
    if (!this.current() || this.host.state.dirty || this.host.languageBlocked()) {
      throw Error('工作范围已变化。');
    }
    const targetRef = refOf(revision);
    if (
      sameCanonicalJson(this.host.state.ref, targetRef) &&
      sameCanonicalJson(this.host.state.draft?.pageDocument, revision.document)
    ) {
      return;
    }
    const parsed = createCanvasAuthoringDraft({ ...revision.document });
    if (!parsed.ok) {
      throw Error(parsed.message);
    }
    this.host.change(parsed.draft);
    this.host.patchState({ ref: targetRef, dirty: false, save: null });
    await this.host.attachSync(undefined, true);
    this.host.emit();
    if (!this.current() || this.host.state.sync?.protection === 'failed') {
      throw Error('最新工作副本保护失败。');
    }
  }

  acquire(newPageId?: string, workingCopy = false): LanguageLease {
    if (!this.current()) {
      throw Error('工作范围已变化。');
    }
    this.host.setPreparation(null);
    try {
      return this.host.beginLanguage(newPageId, workingCopy);
    } catch (error) {
      this.host.setPreparation(this.token);
      throw error;
    }
  }

  release(): void {
    if (this.host.preparation !== this.token) {
      return;
    }
    this.host.setPreparation(null);
    this.host.patchState({ languageLocked: this.host.recoveryLocked() });
    this.host.emit();
  }
}

export function createPreparationLease(
  host: CoordinatorLeaseHost,
  token: symbol,
  identity: string,
): PreparationLease {
  const controller = new PreparationLeaseController(host, token, identity);
  return {
    current: (): boolean => controller.current(),
    flush: (callback: () => void): void => controller.flush(callback),
    synchronize: (): Promise<void> => controller.synchronize(),
    protectWorkingCopy: (): ReturnType<PreparationLease['protectWorkingCopy']> =>
      controller.protectWorkingCopy(),
    rebaseTitle: (revision: PageRevision, title: string): Promise<void> =>
      controller.rebaseTitle(revision, title),
    latest: (signal: AbortSignal): Promise<PageRevision> => controller.latest(signal),
    adoptLatest: (revision: PageRevision): Promise<void> => controller.adoptLatest(revision),
    acquire: (newPageId?: string, workingCopy = false): LanguageLease =>
      controller.acquire(newPageId, workingCopy),
    release: (): void => controller.release(),
  };
}

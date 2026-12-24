import { normalizePageDocument } from '@metriccanvas/page';
import type { SavedDraft } from '../../dialogue/port';
import type { PageRevision } from '../../page-assets/contract';
import {
  createCanvasAuthoringDraft,
  projectCanvasDraft,
  type CanvasAuthoringDraft,
} from '../editing/document-edit';
import type { AuthoringPort, AuthoringSnapshot, DraftRef, SaveOutcome } from './coordinator-helpers';
import type { createAuthoringSync } from './authoring-sync';
import { refOf } from './coordinator-helpers';

export interface CoordinatorLeaseHost {
  readonly port: AuthoringPort;
  readonly manualSave: boolean | null;
  readonly state: AuthoringSnapshot;
  readonly sync: ReturnType<typeof createAuthoringSync> | null;
  readonly retainDimensionValues: boolean;
  isLanguageLeaseActive: (token: symbol, expectedScope: string) => boolean;
  isPreparationActive: (token: symbol) => boolean;
  languageBlocked: () => boolean;
  acceptSavedDraft: (draft: SavedDraft, lease?: symbol, newPage?: boolean) => boolean;
  commitLeaseWorkingCopy: (
    draft: CanvasAuthoringDraft,
    onScopeAdvance: (nextScope: string) => void,
  ) => Promise<void>;
  commitLeaseRevision: (
    revision: PageRevision,
    onScopeAdvance: (nextScope: string) => void,
  ) => Promise<void>;
  releaseLanguageLease: (token: symbol) => void;
  withPreparationFlush: (token: symbol, callback: () => void) => void;
  save: (preparationPermit?: symbol) => Promise<SaveOutcome | null>;
  commitTitleRebase: (revision: PageRevision, draft: CanvasAuthoringDraft) => Promise<void>;
  adoptPreparationLatest: (token: symbol, revision: PageRevision) => Promise<void>;
  promotePreparationToLanguage: (
    token: symbol,
    newPageId?: string,
    workingCopy?: boolean,
  ) => LanguageLease;
  releasePreparationLease: (token: symbol) => void;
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
    initialScope: string,
    newPageId: string | null,
    workingCopy: boolean,
  ) {
    this.host = host;
    this.token = token;
    this.newPageId = newPageId;
    this.workingCopy = workingCopy;
    this.expected = initialScope;
  }

  current(): boolean {
    return this.host.isLanguageLeaseActive(this.token, this.expected);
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
    await this.host.commitLeaseWorkingCopy(parsed.draft, (nextScope): void => {
      this.expected = nextScope;
    });
  }

  async applyRevision(revision: PageRevision): Promise<void> {
    if (!this.workingCopy || !this.current()) {
      throw Error('本轮页面更新已过期。');
    }
    await this.host.commitLeaseRevision(revision, (nextScope): void => {
      this.expected = nextScope;
    });
  }

  release(): void {
    this.host.releaseLanguageLease(this.token);
  }
}

export function createLanguageLease(
  host: CoordinatorLeaseHost,
  token: symbol,
  initialScope: string,
  identity: { actorId: string; workspaceId: string },
  newPageId?: string,
  workingCopy = false,
): LanguageLease {
  const controller = new LanguageLeaseController(
    host,
    token,
    initialScope,
    newPageId ?? null,
    workingCopy,
  );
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

  constructor(host: CoordinatorLeaseHost, token: symbol) {
    this.host = host;
    this.token = token;
  }

  current(): boolean {
    return this.host.isPreparationActive(this.token);
  }

  flush(callback: () => void): void {
    this.host.withPreparationFlush(this.token, callback);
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
    await this.host.commitTitleRebase(revision, parsed.draft);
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

  adoptLatest(revision: PageRevision): Promise<void> {
    return this.host.adoptPreparationLatest(this.token, revision);
  }

  acquire(newPageId?: string, workingCopy = false): LanguageLease {
    return this.host.promotePreparationToLanguage(this.token, newPageId, workingCopy);
  }

  release(): void {
    this.host.releasePreparationLease(this.token);
  }
}

export function createPreparationLease(
  host: CoordinatorLeaseHost,
  token: symbol,
): PreparationLease {
  const controller = new PreparationLeaseController(host, token);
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

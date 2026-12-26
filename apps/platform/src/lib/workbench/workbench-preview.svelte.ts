import type { PageRevision } from '../page-assets/contract';
import { pageListEntry, parseRuntimePage } from '../page-bridge';
import type { createAuthoringCoordinator, DraftRef } from './session/authoring-coordinator';

interface SavedPreviewInfo {
  title: string;
  revisionNumber: number;
  status: '草稿' | '已发布' | '状态待核实';
}

/** A saved target may be selected before the panel opens. Explicit exit clears both. */
export class WorkbenchPreview {
  #open = $state(false);
  #ref = $state.raw<Readonly<DraftRef> | null>(null);
  #info = $state.raw<Readonly<SavedPreviewInfo> | null>(null);
  #request = 0;

  get open(): boolean {
    return this.#open;
  }

  get ref(): Readonly<DraftRef> | null {
    return this.#ref;
  }

  get info(): Readonly<SavedPreviewInfo> | null {
    return this.#info;
  }

  select(open: boolean, ref: DraftRef | null): void {
    this.#request++;
    this.#info = null;
    this.#ref = ref && Object.freeze({ ...ref });
    this.#open = open;
  }

  async read(
    coordinator: Pick<ReturnType<typeof createAuthoringCoordinator>, 'preview'>,
    pageId: string,
    revisionId: string,
    signal?: AbortSignal,
  ): Promise<PageRevision> {
    const ref = this.#ref;
    const matchesTarget = ref !== null && ref.pageId === pageId && ref.revisionId === revisionId;
    if (!matchesTarget || signal?.aborted) {
      throw Error('预览目标已变化。');
    }
    const request = ++this.#request;
    const revision = await coordinator.preview(ref, signal);
    if (signal?.aborted || this.#request !== request) {
      throw Error('预览目标已变化。');
    }
    const parsed = parseRuntimePage(revision.document);
    this.#info = {
      title: parsed.ok ? pageListEntry(parsed.page).title : pageId,
      revisionNumber: revision.revisionNumber,
      status: formatSavedPreviewStatus(revision.isDraft),
    };
    return revision;
  }
}

function formatSavedPreviewStatus(isDraft?: boolean | null): '草稿' | '已发布' | '状态待核实' {
  if (isDraft === false) {
    return '已发布';
  }
  if (isDraft === true) {
    return '草稿';
  }
  return '状态待核实';
}

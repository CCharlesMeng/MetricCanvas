import type { CanvasAuthoringDraft } from '../editing/document-edit';
import type { DurableAuthoringState } from './authoring-sync';

/**
 * Seam for local authoring undo/redo history management (D3).
 *
 * Batch 3 keeps the exact single-step `undoDraft` semantics and IndexedDB
 * storage layout (format 1/2/3). A future feature wave can swap in a
 * multi-step undo/redo controller implementing this contract.
 */
export interface HistoryController {
  canUndo(state: Pick<DurableAuthoringState, 'undoDraft'>): boolean;
  record(state: Pick<DurableAuthoringState, 'undoDraft'>, previousDraft: CanvasAuthoringDraft): void;
  peekUndo(state: Pick<DurableAuthoringState, 'undoDraft'>): CanvasAuthoringDraft | null;
  applyUndo(state: Pick<DurableAuthoringState, 'draft' | 'undoDraft'>, targetDraft: CanvasAuthoringDraft): void;
}

export class SingleStepHistoryController implements HistoryController {
  canUndo(state: Pick<DurableAuthoringState, 'undoDraft'>): boolean {
    return !!state.undoDraft;
  }

  record(state: Pick<DurableAuthoringState, 'undoDraft'>, previousDraft: CanvasAuthoringDraft): void {
    state.undoDraft = structuredClone(previousDraft);
  }

  peekUndo(state: Pick<DurableAuthoringState, 'undoDraft'>): CanvasAuthoringDraft | null {
    return state.undoDraft ? structuredClone(state.undoDraft) : null;
  }

  applyUndo(state: Pick<DurableAuthoringState, 'draft' | 'undoDraft'>, targetDraft: CanvasAuthoringDraft): void {
    state.draft = targetDraft;
    delete state.undoDraft;
  }
}

export function createSingleStepHistoryController(): HistoryController {
  return new SingleStepHistoryController();
}

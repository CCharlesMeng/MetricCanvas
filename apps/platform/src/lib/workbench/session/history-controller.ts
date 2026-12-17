import type { CanvasAuthoringDraft } from '../editing/document-edit';
import type { DurableAuthoringState } from './authoring-sync';

export const DEFAULT_HISTORY_MAX_STEPS = 30;

export type HistoryReadableState = Pick<DurableAuthoringState, 'undoDraft'>;
export type HistoryMutableState = Pick<DurableAuthoringState, 'draft' | 'undoDraft'>;

/**
 * Seam for local authoring undo/redo history management (D3).
 *
 * Keeps the IndexedDB storage layout (format 1/2/3) unchanged by mirroring the
 * top undo entry into `state.undoDraft` so browser reload always retains at
 * least one undoable step.
 */
export interface HistoryController {
  canUndo: (state: HistoryReadableState) => boolean;
  canRedo: (state: HistoryReadableState) => boolean;
  record: (state: HistoryReadableState, previousDraft: CanvasAuthoringDraft) => void;
  peekUndo: (state: HistoryReadableState) => CanvasAuthoringDraft | null;
  applyUndo: (state: HistoryMutableState, targetDraft: CanvasAuthoringDraft) => void;
  peekRedo: (state: HistoryReadableState) => CanvasAuthoringDraft | null;
  applyRedo: (state: HistoryMutableState, targetDraft: CanvasAuthoringDraft) => void;
  clear: (state: HistoryReadableState) => void;
}

export class SingleStepHistoryController implements HistoryController {
  canUndo(state: HistoryReadableState): boolean {
    return !!state.undoDraft;
  }

  canRedo(): boolean {
    return false;
  }

  record(state: HistoryReadableState, previousDraft: CanvasAuthoringDraft): void {
    state.undoDraft = structuredClone(previousDraft);
  }

  peekUndo(state: HistoryReadableState): CanvasAuthoringDraft | null {
    return state.undoDraft ? structuredClone(state.undoDraft) : null;
  }

  applyUndo(state: HistoryMutableState, targetDraft: CanvasAuthoringDraft): void {
    state.draft = targetDraft;
    delete state.undoDraft;
  }

  peekRedo(): CanvasAuthoringDraft | null {
    return null;
  }

  applyRedo(): void {}

  clear(state: HistoryReadableState): void {
    delete state.undoDraft;
  }
}

function normalizeMaxSteps(maxSteps: number): number {
  return Number.isFinite(maxSteps) && maxSteps >= 1
    ? Math.floor(maxSteps)
    : DEFAULT_HISTORY_MAX_STEPS;
}

export class MultiStepHistoryController implements HistoryController {
  private readonly maxSteps: number;
  private readonly undoStack: CanvasAuthoringDraft[] = [];
  private readonly redoStack: CanvasAuthoringDraft[] = [];

  constructor(maxSteps = DEFAULT_HISTORY_MAX_STEPS) {
    this.maxSteps = normalizeMaxSteps(maxSteps);
  }

  private pushBounded(stack: CanvasAuthoringDraft[], draft: CanvasAuthoringDraft): void {
    stack.push(structuredClone(draft));
    while (stack.length > this.maxSteps) {
      stack.shift();
    }
  }

  private syncUndoMirror(state: HistoryReadableState): void {
    const top = this.undoStack.at(-1);
    if (top) {
      state.undoDraft = structuredClone(top);
    } else {
      delete state.undoDraft;
    }
  }

  canUndo(state: HistoryReadableState): boolean {
    return this.undoStack.length > 0 || !!state.undoDraft;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  record(state: HistoryReadableState, previousDraft: CanvasAuthoringDraft): void {
    this.pushBounded(this.undoStack, previousDraft);
    this.redoStack.length = 0;
    this.syncUndoMirror(state);
  }

  peekUndo(state: HistoryReadableState): CanvasAuthoringDraft | null {
    const top = this.undoStack.at(-1) ?? state.undoDraft;
    return top ? structuredClone(top) : null;
  }

  applyUndo(state: HistoryMutableState, targetDraft: CanvasAuthoringDraft): void {
    this.pushBounded(this.redoStack, state.draft);
    if (this.undoStack.length > 0) {
      this.undoStack.pop();
    }
    state.draft = structuredClone(targetDraft);
    this.syncUndoMirror(state);
  }

  peekRedo(): CanvasAuthoringDraft | null {
    const top = this.redoStack.at(-1);
    return top ? structuredClone(top) : null;
  }

  applyRedo(state: HistoryMutableState, targetDraft: CanvasAuthoringDraft): void {
    this.pushBounded(this.undoStack, state.draft);
    if (this.redoStack.length > 0) {
      this.redoStack.pop();
    }
    state.draft = structuredClone(targetDraft);
    this.syncUndoMirror(state);
  }

  clear(state: HistoryReadableState): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    delete state.undoDraft;
  }
}

export function createSingleStepHistoryController(): HistoryController {
  return new SingleStepHistoryController();
}

export function createMultiStepHistoryController(
  maxSteps = DEFAULT_HISTORY_MAX_STEPS,
): HistoryController {
  return new MultiStepHistoryController(maxSteps);
}

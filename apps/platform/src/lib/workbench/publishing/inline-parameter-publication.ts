import {
  applyPageParamSelection,
  type ExtractionContext,
  extractPageParams,
  type PageDocument,
  type PageParamExtraction,
  resolvePageParams,
} from '@metriccanvas/page';
import type { TextValue } from '../../page-bridge';

type InlineParameterPublication = Pick<
  InlineParameterPublicationController,
  | 'snapshot'
  | 'subscribe'
  | 'prepare'
  | 'select'
  | 'setInputs'
  | 'setTextReplacements'
  | 'preview'
  | 'confirmAndPublish'
  | 'invalidate'
  | 'cancel'
  | 'dispose'
>;

export interface VerifiedParameterSource extends ExtractionContext {
  document: unknown;
}

export interface ParameterSourcePort {
  /** Trusted program channel: return the exact final DQE-verified revision, not model-authored JSON. */
  readVerifiedSource: (expectedBaseline: string) => Promise<VerifiedParameterSource>;
}

export interface InlinePublicationState {
  phase: 'idle' | 'busy' | 'review' | 'stale' | 'error' | 'queued' | 'unknown' | 'published';
  message: string;
  extraction: PageParamExtraction | null;
  selected: string[];
  inputs: Record<string, unknown>;
  submissionStarted: boolean;
  document: PageDocument | null;
  previewDocument: PageDocument | null;
  previewResult: unknown;
}

export interface InlineSaveReceipt {
  status: 'queued' | 'unknown' | 'confirmed' | 'rejected';
  message?: string;
}

export interface InlineParameterPublicationOptions extends ParameterSourcePort {
  sourceKey: () => string;
  preview: (document: PageDocument, signal: AbortSignal) => Promise<unknown>;
  /** Existing durable single-write path owns persistence and authoritative receipts. */
  save: (
    document: PageDocument,
    sourceKey: string,
    selectedIds: readonly string[],
  ) => Promise<InlineSaveReceipt>;
}

function isPlainRecord(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function projectSaveReceipt(result: InlineSaveReceipt): Pick<InlinePublicationState, 'phase' | 'message'> {
  let phase: InlinePublicationState['phase'];
  if (result.status === 'confirmed') {
    phase = 'published';
  } else if (result.status === 'rejected') {
    phase = 'error';
  } else {
    phase = result.status;
  }
  let fallbackMessage: string;
  if (result.status === 'queued') {
    fallbackMessage = '已加入现有保存队列，等待提供方回执。';
  } else if (result.status === 'confirmed') {
    fallbackMessage = '提供方已确认保存。';
  } else {
    fallbackMessage = '保存结果未确认，请核实原操作。';
  }
  return { phase, message: result.message ?? fallbackMessage };
}

class InlineParameterPublicationController {
  private readonly options: InlineParameterPublicationOptions;
  private readonly listeners = new Set<(state: InlinePublicationState) => void>();
  private state: InlinePublicationState = {
    phase: 'idle',
    message: '',
    extraction: null,
    selected: [],
    inputs: {},
    submissionStarted: false,
    document: null,
    previewDocument: null,
    previewResult: null,
  };
  private sourceKey = '';
  private generation = 0;
  private submitted = false;
  private controller: AbortController | null = null;
  private textReplacements: Record<string, TextValue> = {};

  constructor(options: InlineParameterPublicationOptions) {
    this.options = options;
  }

  snapshot(): InlinePublicationState {
    return structuredClone(this.state);
  }

  private emit(change: Partial<InlinePublicationState>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) {
      listener(this.snapshot());
    }
  }

  private isCurrent(): boolean {
    try {
      return this.sourceKey === this.options.sourceKey();
    } catch {
      return false;
    }
  }

  private clearPreviewState(): void {
    this.generation++;
    this.controller?.abort();
    this.emit({ previewDocument: null, previewResult: null, document: null });
  }

  subscribe(listener: (state: InlinePublicationState) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  async prepare(): Promise<void> {
    if (this.submitted || this.state.phase === 'busy') {
      return;
    }
    const turn = ++this.generation;
    this.emit({ phase: 'busy', message: '读取最终已验证查询…' });
    try {
      this.sourceKey = this.options.sourceKey();
      const source = await this.options.readVerifiedSource(this.sourceKey);
      if (turn !== this.generation) {
        return;
      }
      if (!this.isCurrent()) {
        throw Error('来源已改变');
      }
      if (source.baseline !== this.sourceKey) {
        throw Error('已验证查询基线与当前修订不一致');
      }
      const extraction = extractPageParams(source.document, source);
      if (!extraction.ok) {
        throw Error(extraction.issues[0].message);
      }
      this.textReplacements = {};
      this.emit({
        phase: 'review',
        extraction,
        selected: extraction.candidates
          .filter((candidate): boolean => candidate.defaultSelected)
          .map((candidate): string => candidate.id),
        inputs: {},
        document: null,
        previewDocument: null,
        previewResult: null,
        message: '核对原值与覆盖范围，选择参数后预览。',
      });
    } catch (error) {
      if (turn === this.generation) {
        this.emit({ phase: 'error', message: String(error) });
      }
    }
  }

  select(ids: string[]): void {
    if (this.submitted || this.state.phase === 'busy') {
      return;
    }
    this.clearPreviewState();
    this.emit({ selected: [...ids], phase: 'review' });
  }

  setInputs(inputs: Record<string, unknown>): void {
    if (this.submitted || this.state.phase === 'busy') {
      return;
    }
    this.clearPreviewState();
    if (!isPlainRecord(inputs)) {
      throw Error('参数必须为对象');
    }
    this.emit({ inputs: structuredClone(inputs) });
  }

  setTextReplacements(replacements: Record<string, TextValue>): void {
    if (this.submitted || this.state.phase === 'busy') {
      return;
    }
    this.clearPreviewState();
    if (!isPlainRecord(replacements)) {
      throw Error('文本修正必须为对象');
    }
    this.textReplacements = structuredClone(replacements);
  }

  async preview(): Promise<void> {
    if (this.submitted || !this.state.extraction) {
      return;
    }
    if (this.state.phase === 'busy' || this.state.phase === 'stale') {
      return;
    }
    if (!this.isCurrent()) {
      this.invalidate();
      return;
    }
    this.clearPreviewState();
    const turn = this.generation;
    this.controller = new AbortController();
    this.emit({ phase: 'busy', message: '以本次输入验证模板…' });
    try {
      const selected = applyPageParamSelection(
        this.state.extraction,
        this.state.selected,
        this.textReplacements,
      );
      if (!selected.ok) {
        throw Error(selected.issues[0].message);
      }
      const resolved = resolvePageParams(selected.document, {
        ...selected.originalValues,
        ...this.state.inputs,
      });
      if (!resolved.ok) {
        throw Error(resolved.issues[0].message);
      }
      const result = await this.options.preview(resolved.document, this.controller.signal);
      if (turn !== this.generation || !this.isCurrent()) {
        this.invalidate();
        return;
      }
      this.emit({
        phase: 'review',
        document: selected.document,
        previewDocument: resolved.document,
        previewResult: result,
        message: '预览完成；确认后保存无值模板。',
      });
    } catch (error) {
      if (turn === this.generation) {
        this.emit({
          phase: 'error',
          message: String(error),
          previewDocument: null,
          document: null,
        });
      }
    }
  }

  async confirmAndPublish(): Promise<void> {
    if (this.submitted || this.state.phase !== 'review') {
      return;
    }
    if (!this.state.document || !this.state.previewDocument) {
      return;
    }
    if (!this.isCurrent()) {
      this.invalidate();
      return;
    }
    this.submitted = true;
    const turn = this.generation;
    const document = structuredClone(this.state.document);
    this.emit({ phase: 'busy', submissionStarted: true, message: '提交无值模板…' });
    try {
      const result = await this.options.save(document, this.sourceKey, [...this.state.selected]);
      if (turn !== this.generation) {
        return;
      }
      this.emit(projectSaveReceipt(result));
    } catch (error) {
      if (turn === this.generation) {
        this.emit({ phase: 'unknown', message: `保存结果未确认：${String(error)}` });
      }
    }
  }

  invalidate(): void {
    if (!this.sourceKey || this.isCurrent() || this.submitted) {
      return;
    }
    this.clearPreviewState();
    this.emit({ phase: 'stale', extraction: null, message: '来源修订或身份已改变，请重新准备。' });
  }

  cancel(): void {
    if (this.submitted) {
      return;
    }
    this.clearPreviewState();
    this.emit({
      phase: 'idle',
      extraction: null,
      selected: [],
      inputs: {},
      message: '已取消本次评审。',
    });
  }

  dispose(): void {
    this.generation++;
    this.controller?.abort();
    this.listeners.clear();
  }
}

export function createInlineParameterPublication(
  options: InlineParameterPublicationOptions,
): InlineParameterPublication {
  const controller = new InlineParameterPublicationController(options);
  return {
    snapshot: (): InlinePublicationState => controller.snapshot(),
    subscribe: (listener: (state: InlinePublicationState) => void): (() => void) =>
      controller.subscribe(listener),
    prepare: (): Promise<void> => controller.prepare(),
    select: (ids: string[]): void => controller.select(ids),
    setInputs: (inputs: Record<string, unknown>): void => controller.setInputs(inputs),
    setTextReplacements: (replacements: Record<string, TextValue>): void =>
      controller.setTextReplacements(replacements),
    preview: (): Promise<void> => controller.preview(),
    confirmAndPublish: (): Promise<void> => controller.confirmAndPublish(),
    invalidate: (): void => controller.invalidate(),
    cancel: (): void => controller.cancel(),
    dispose: (): void => controller.dispose(),
  };
}

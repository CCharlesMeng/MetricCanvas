type AutomaticSaveFeedback =
  | { phase: 'saving' }
  | { phase: 'saved'; scope: string; label: string };

/** Owns presentation and publication occupancy. The coordinator still decides what can be saved. */
export class WorkbenchSaveFeedback {
  #automatic = $state.raw<AutomaticSaveFeedback | null>(null);
  #error = $state('');
  #errorVersion = 0;
  #publication: symbol | null = null;
  #closed = false;
  readonly #scope: () => string;

  constructor(scope: () => string) {
    this.#scope = scope;
  }

  get directPublishing(): boolean {
    return this.#publication !== null;
  }

  get silentAutoSave(): boolean {
    return this.#automatic !== null;
  }

  get autoSavedLabel(): string {
    return this.#automatic?.phase === 'saved' ? this.#automatic.label : '';
  }

  get saveError(): string {
    return this.#error;
  }

  beginAutoSave(): (label?: string) => void {
    const attempt = { phase: 'saving' } as const;
    if (!this.#closed) {
      this.#automatic = attempt;
    }
    return (label): void => {
      if (this.#closed || this.#automatic !== attempt) {
        return;
      }
      this.#automatic = label ? { phase: 'saved', scope: this.#scope(), label } : null;
    };
  }

  reconcileScope(): void {
    if (!this.#closed && this.#automatic?.phase === 'saved' && this.#automatic.scope !== this.#scope()) {
      this.#automatic = null;
    }
  }

  beginExplicitAction(action: 'save' | 'cloud-save' | 'publish'): void {
    if (this.#closed) {
      return;
    }
    this.#automatic = null;
    this.#errorVersion++;
    if (action !== 'cloud-save') {
      this.#error = '';
    }
  }

  acquirePublication(): (() => void) | null {
    if (this.#publication || this.#closed) {
      return null;
    }
    const token = Symbol('publish');
    this.#publication = token;
    return (): void => {
      if (this.#publication === token) {
        this.#publication = null;
      }
    };
  }

  acceptPage(): void {
    if (!this.#closed) {
      this.#automatic = null;
      this.dismissError();
    }
  }

  dismissError(): void {
    this.reportError('');
  }

  reportError(message: string): void {
    if (!this.#closed) {
      this.#errorVersion++;
      this.#error = message;
    }
  }

  /** An older rejection must not replace a newer error, dismissal or manual action. */
  captureFailure(): (message: string) => void {
    const version = this.#errorVersion;
    const scope = this.#scope();
    return (message): void => {
      if (version === this.#errorVersion && scope === this.#scope()) {
        this.reportError(message);
      }
    };
  }

  close(): void {
    this.#closed = true;
    this.#publication = null;
  }
}

import { mount, unmount } from 'svelte';
import { versionPolicy } from '@metriccanvas/page';
import { RuntimeView } from '@metriccanvas/engine/ui';
import type { RuntimeDataGateway } from '@metriccanvas/engine';

function createExportFrameObserver(
  target: HTMLElement,
  consume: (view: HTMLElement) => void,
  onFacts: (facts: { pageCount: number }) => void,
): typeof Worker {
  const OriginalWorker = window.Worker;
  return class extends OriginalWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      const view = target.ownerDocument
        .querySelector<HTMLIFrameElement>('[data-report-export-frame]')
        ?.contentDocument?.querySelector<HTMLElement>('[data-export-view]');
      if (!view) {
        return;
      }
      consume(view);
      const { width, height } = view.getBoundingClientRect();
      const landscape = Boolean(view.querySelector('[data-export-orientation="landscape"]'));
      onFacts({
        pageCount: Math.ceil(height / Math.floor(width * (landscape ? 210 / 297 : 297 / 210))),
      });
    }
  };
}

function waitButtonIdle(button: HTMLButtonElement): Promise<void> {
  return new Promise((resolve, reject): void => {
    const deadline = performance.now() + 60_000;
    const inspect = (): void => {
      if (performance.now() > deadline) {
        reject(Error('PDF fixture timed out'));
        return;
      }
      if (!button.disabled) {
        if (button.title) {
          reject(Error(button.title));
        } else {
          resolve();
        }
        return;
      }
      requestAnimationFrame(inspect);
    };
    requestAnimationFrame(inspect);
  });
}

export function mountPdfRuntimeFixture(
  target: HTMLElement,
  input: unknown,
  dataGateway?: RuntimeDataGateway,
): {
  dispose: () => Promise<void>;
  export: (consume: (view: HTMLElement) => void) => Promise<{ pageCount: number }>;
} {
  const document = structuredClone(input) as {
    schemaVersion: string;
    layoutForm?: string;
    sections: Array<{ components: Array<{ type: string; props: Record<string, unknown> }> }>;
  };
  document.schemaVersion = versionPolicy.current;
  const header = document.sections
    .flatMap(
      (section): Array<{ type: string; props: Record<string, unknown> }> => section.components,
    )
    .find((component): boolean => component.type === 'reportHeader');
  if (!header || document.layoutForm === 'dashboard') {
    throw Error('PDF fixture requires a Report header');
  }
  if (!header.props.exportButtons) {
    header.props.pdfExport = { filename: 'runtime-fidelity' };
  }
  const runtime = mount(RuntimeView, { target, props: { document, dataGateway } });
  return {
    dispose: (): Promise<void> => unmount(runtime),
    async export(consume: (view: HTMLElement) => void): Promise<{ pageCount: number }> {
      const button = target.querySelector<HTMLButtonElement>('[data-report-pdf-download]');
      if (!button) {
        throw Error('PDF button missing');
      }
      const OriginalWorker = window.Worker;
      let facts: { pageCount: number } | undefined;
      window.Worker = createExportFrameObserver(target, consume, (next): void => {
        facts = next;
      });
      try {
        button.click();
        await waitButtonIdle(button);
        if (!facts) {
          throw Error('PDF Worker did not start');
        }
        return facts;
      } finally {
        window.Worker = OriginalWorker;
      }
    },
  };
}

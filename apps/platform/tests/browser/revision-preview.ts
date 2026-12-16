import { mount } from 'svelte';
import { prepareExecution, type ExecutionBootstrap } from '@metriccanvas/engine';
import { normalizePageDocument, type PageDocument } from '@metriccanvas/page';
import RevisionPreviewHarness from './RevisionPreviewHarness.svelte';
import type { PageRevision } from '../../src/lib/page-assets/contract';
import fixture from '../fixtures/revision-preview.json';
import { requireFixtureValue } from '../support/require-fixture-value';

interface PreviewTestBridge {
  pending: Record<string, (value: unknown) => void>;
  signals: Record<string, AbortSignal | undefined>;
  calls: string[];
  documents: Record<string, PageDocument>;
  controls: { change: (next: string) => void; remove: () => void };
  resolveRead: (id: string) => void;
  resolveExecution: (id: string, wrong?: boolean, changed?: boolean) => void;
}

declare global {
  interface Window {
    __mcRevisionPreview?: PreviewTestBridge;
  }
}

const pending: Record<string, (value: unknown) => void> = {};
const signals: Record<string, AbortSignal | undefined> = {};
const calls: string[] = [];
const documents: Record<string, PageDocument> = {};

function deferred<T>(key: string, signal?: AbortSignal): Promise<T> {
  calls.push(key);
  signals[key] = signal;
  return new Promise<T>((resolve): void => {
    pending[key] = resolve as (value: unknown) => void;
  });
}

function resolveRead(id: string): void {
  const doc = structuredClone(fixture.response.document) as unknown as Record<string, unknown>;
  doc.schemaVersion = '6.5';
  doc.params = [{ id: 'heading', type: 'string', required: true, default: `READ-${id}` }];
  const sections = doc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
  sections[0].components[0].props.title = { param: 'heading' };
  if (id === 'r6') {
    const rows = sections[0].components[0].props.rows as Array<Record<string, unknown>>;
    rows[0].showDefinition = false;
  }
  const sources = doc.dataSources as Record<string, { source: Record<string, unknown> }>;
  const responseSources = fixture.response.dataSources as Record<string, { rows: unknown[] }>;
  for (const [key, ds] of Object.entries(sources)) {
    ds.source.initial = { capturedAt: '2026-09-14T00:00:00Z', rows: responseSources[key].rows };
  }
  const pageDoc = doc as unknown as PageDocument;
  documents[id] = structuredClone(pageDoc);
  pending[`read:${id}`]?.({
    pageId: 't04-example',
    revisionId: id,
    resourceId: 'metadata-a',
    revisionNumber: 1,
    document: pageDoc,
    baseRevisionId: null,
    contentHash: 'fixture',
    dataContextVersion: null,
    createdBy: 'fixture',
    createdAt: '2026-09-14',
  } satisfies PageRevision);
}

function resolveExecution(id: string, wrong = false, changed = false): void {
  const request = structuredClone(fixture.request);
  request.target.ref.revisionId = wrong ? 'wrong' : id;
  request.operationId = `execute-${id}`;
  request.explicitInputs = { heading: `EXEC-${id}` };
  const response = structuredClone(fixture.response) as Record<string, unknown>;
  response.target = structuredClone(request.target);
  response.operationId = request.operationId;
  const baseDoc = documents[id];
  const returnedDoc =
    id === 'r6'
      ? structuredClone(baseDoc)
      : ((): PageDocument => {
          const normalized = normalizePageDocument(baseDoc);
          return normalized.ok ? normalized.document : structuredClone(baseDoc);
        })();
  response.document = returnedDoc;
  response.appliedInputs = { heading: `EXEC-${id}` };
  if (changed) {
    const sections = (
      returnedDoc as unknown as {
        sections: Array<{ components: Array<{ props: Record<string, unknown> }> }>;
      }
    ).sections;
    sections[0].components[1].props.title = 'REPLACED-DOCUMENT';
  }
  pending[`execute:${id}`]?.(
    prepareExecution(request as Parameters<typeof prepareExecution>[0], response),
  );
}

const plain = new URLSearchParams(location.search).has('plain');
const mounted = mount(RevisionPreviewHarness, {
  target: requireFixtureValue(document.getElementById('app'), '修订预览挂载点'),
  props: {
    readRevision: (_pageId: string, revId: string, signal?: AbortSignal): Promise<PageRevision> =>
      deferred<PageRevision>(`read:${revId}`, signal),
    executeRevision: plain
      ? undefined
      : (rev: PageRevision, signal: AbortSignal): Promise<ExecutionBootstrap> =>
          deferred<ExecutionBootstrap>(`execute:${rev.revisionId}`, signal),
  },
});

window.__mcRevisionPreview = {
  pending,
  signals,
  calls,
  documents,
  controls: {
    change: (next: string): void => {
      if (typeof mounted.change === 'function') {
        mounted.change(next);
      }
    },
    remove: (): void => {
      if (typeof mounted.remove === 'function') {
        mounted.remove();
      }
    },
  },
  resolveRead,
  resolveExecution,
};

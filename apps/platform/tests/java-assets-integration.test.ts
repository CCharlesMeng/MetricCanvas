import type { ActionRecord } from '../src/lib/page-assets/management';
import type { PageRevision } from '../src/lib/page-assets/contract';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPageAssetsClient } from '../src/lib/page-assets/java-adapter';
import { installRuntimeConfig } from '../src/lib/runtime-config';
import { createSingleSavePort } from '../src/lib/page-assets/single-save';
import {
  createAuthoringSync,
  type DurableAuthoringState,
} from '../src/lib/workbench/session/authoring-sync';
import { createCanvasAuthoringDraft } from '../src/lib/workbench/editing/document-edit';
import type { PageDocument } from '@metriccanvas/page';
import { extractPageParams, applyPageParamSelection, canonicalizeJson } from '@metriccanvas/page';
import tokensSource from '../../../packages/page/fixtures/parameter-extraction/tokens-parameter-source.json';
import {
  createAuthoringCoordinator,
  confirmedPageAssetCapabilities,
} from '../src/lib/workbench/session/authoring-coordinator';
import { requireFixtureValue } from './support/require-fixture-value';

const document: PageDocument = {
  schemaVersion: '6.5',
  id: 'test-page',
  layout: 'report',
  dataSources: {},
  sections: [
    {
      id: 'main',
      components: [{ id: 't', type: 'text', layout: { span: 12 }, props: { body: '内容' } }],
    },
  ],
};
const config = {
  dqeEndpoint: '',
  pageMetadataBaseUrl: 'https://java.test/rest/cdi/cdinl2databuilderservice/v1',
  authToken: 'test-token',
  operatorId: 'user',
  workspaceId: 'ws',
};
const receipt = {
  retCode: 'CBC.0000',
  page_id: document.id,
  page_metadata_id: 'resource/1',
  revision_id: 'r2',
  revision_number: 2,
  is_draft: true,
  page_metadata_definition: JSON.stringify(document),
};
const asset = { resourceId: 'resource/1', pageId: document.id };
afterEach((): void => installRuntimeConfig(null));

it('publishes an extracted 6.5 template through the actual coordinator and single-save Java adapter', async (): Promise<void> => {
  installRuntimeConfig(config);
  const writes: Record<string, unknown>[] = [];
  const api = createPageAssetsClient({
    fetchImpl: async (_url, init): Promise<Response> => {
      if (init?.method === 'PUT') {
        const body: Record<string, unknown> = JSON.parse(String(init.body));
        writes.push(body);
        return Response.json({
          ...receipt,
          page_id: tokensSource.id,
          is_draft: false,
          page_metadata_definition: body.page_metadata_definition,
        });
      }
      return Response.json({
        ...receipt,
        page_id: tokensSource.id,
        revision_id: 'r1',
        revision_number: 1,
        page_metadata_definition: JSON.stringify(tokensSource),
      });
    },
  });
  const coordinator = createAuthoringCoordinator({
    port: {
      capabilities: confirmedPageAssetCapabilities,
      assets: api,
      getLatest: async (): Promise<PageRevision> => api.read({ ...asset, pageId: tokensSource.id }),
      getRevision: async (): Promise<PageRevision> =>
        api.read({ ...asset, pageId: tokensSource.id }),
      saveRevision: async (): Promise<never> => {
        throw Error('legacy save must not be called');
      },
    },
    identity: (): { actorId: string; workspaceId: string } => ({
      actorId: 'user',
      workspaceId: 'ws',
    }),
  });
  let stored: DurableAuthoringState | undefined;
  let version = 0;
  coordinator.enableAutoSync({
    storage: {
      read: async (): Promise<{ version: number; value: DurableAuthoringState } | null> =>
        stored ? { version, value: structuredClone(stored) } : null,
      write: async (_scope, _version, value): Promise<number> => {
        stored = structuredClone(value);
        return ++version;
      },
    },
    port: createSingleSavePort(api),
  });
  await coordinator.load(tokensSource.id, { resourceId: asset.resourceId });
  expect(coordinator.snapshot().error).toBe('');
  await vi.waitFor((): void => expect(coordinator.snapshot().sync?.protection).toBe('protected'));
  const baseline = canonicalizeJson({
    ref: coordinator.requireSynchronizedRef(),
    scope: coordinator.scope(),
  });
  const e = extractPageParams(tokensSource, {
    baseline,
    dimensionIdentities: Object.fromEntries(
      Object.keys(tokensSource.dataSources).map((id): [string, { 区域: string }] => [
        id,
        { 区域: 'region' },
      ]),
    ),
  });
  if (!e.ok) {
    throw Error('fixture');
  }
  const selected = applyPageParamSelection(
    e,
    e.candidates.map((c): string => c.id),
  );
  if (!selected.ok) {
    throw Error('fixture');
  }
  await expect(
    coordinator.publishTemplate(selected.document, 'stale', ['region', 'report-period']),
  ).rejects.toThrow('来源');
  expect(writes).toHaveLength(0);
  await coordinator.publishTemplate(selected.document, baseline, ['region', 'report-period']);
  await vi.waitFor((): void =>
    expect(coordinator.snapshot().sync?.lastSaved?.revision?.isDraft).toBe(false),
  );
  expect(writes).toHaveLength(1);
  expect(writes[0].is_draft).toBe(false);
  expect(writes[0].layout).toBe('dashboard');
  const { layout: _selectedLayout, ...expectedWireDefinition } = selected.document;
  expect(writes[0].page_metadata_definition).toEqual(expectedWireDefinition);
  expect('layout' in (writes[0].page_metadata_definition as Record<string, unknown>)).toBe(false);
  await coordinator.retrySync();
  expect(writes).toHaveLength(1);
  coordinator.dispose();
});

describe('Java YAML assets boundary', (): void => {
  it('projects YAML directory metadata without requesting definitions and tolerates missing or malformed field summaries', async (): Promise<void> => {
    installRuntimeConfig(config);
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL): Promise<Response> =>
        Response.json({
          retCode: 'CBC.0000',
          total: 3,
          page_metadata_list: [
            {
              ...receipt,
              created_at: '2026-10-01T00:00:00Z',
              supported_fields: JSON.stringify({
                metrics: ['营业额', '营业额', { label: '订单数' }],
                dimensions: [{ name: '地区' }],
              }),
            },
            { ...receipt, page_metadata_id: 'no-summary' },
            { ...receipt, page_metadata_id: 'bad-summary', supported_fields: '{broken' },
          ],
        }),
    );
    const result = await createPageAssetsClient({ fetchImpl }).list({ page: 1, pageSize: 20 });
    expect(result.items[0]).toMatchObject({
      createdAt: '2026-10-01T00:00:00Z',
      supportedFields: { metrics: ['营业额', '订单数'], dimensions: ['地区'] },
    });
    expect(
      result.items
        .slice(1)
        .map(
          (item): { metrics: string[]; dimensions: string[] } | null | undefined =>
            item.supportedFields,
        ),
    ).toEqual([null, null]);
    expect(result.items).toHaveLength(3);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('needDefinition=false');
    expect(String(fetchImpl.mock.calls[0][0])).toContain('layout=dashboard');
  });

  it('lists distinct resources, encodes direct reads, and needs no DQE configuration', async (): Promise<void> => {
    installRuntimeConfig(config);
    const calls: string[] = [];
    const api = createPageAssetsClient({
      fetchImpl: async (input): Promise<Response> => {
        const url = String(input);
        calls.push(url);
        return Response.json(
          url.includes('/user-page-metadata?')
            ? {
                retCode: 'CBC.0000',
                total: 2,
                page_metadata_list: [receipt, { ...receipt, page_metadata_id: 'resource/2' }],
              }
            : receipt,
        );
      },
    });
    expect(
      (await api.list({ page: 1, pageSize: 20, state: 'draft' })).items.map(
        (x): string => x.resourceId,
      ),
    ).toEqual(['resource/1', 'resource/2']);
    expect(calls[0]).toContain('isDraft=true');
    expect((await api.read(asset)).resourceId).toBe(asset.resourceId);
    expect(calls[1]).toContain('/query-page-metadata-for-edit?page_metadata_id=resource%2F1');
    await expect(api.resolve(document.id)).rejects.toMatchObject({ code: 'AMBIGUOUS_RESOURCE' });
  });
  it('maps publish, history, targeted restore and DELETE 204', async (): Promise<void> => {
    installRuntimeConfig(config);
    const calls: Array<[string, RequestInit | undefined]> = [];
    const api = createPageAssetsClient({
      fetchImpl: async (input, init): Promise<Response> => {
        const url = String(input);
        calls.push([url, init]);
        if (init?.method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        if (url.endsWith('/history')) {
          return Response.json({
            retCode: 'CBC.0000',
            history_list: [
              {
                history_id: 'h1',
                page_metadata_id: asset.resourceId,
                draft_version: 1,
                comment: 'first',
              },
            ],
          });
        }
        return Response.json({ ...receipt, is_draft: init?.method === 'PUT' ? false : true });
      },
    });
    expect(
      (
        await api.save({
          target: { kind: 'existing', asset, revisionId: 'r1' },
          document,
          intent: 'publish',
        })
      ).status,
    ).toBe('confirmed');
    expect(JSON.parse(String(calls[0][1]?.body))).toMatchObject({
      base_revision_id: 'r1',
      is_draft: false,
    });
    expect((await api.history(asset))[0].draftVersion).toBe(1);
    expect((await api.restore({ asset, draftVersion: 1 })).status).toBe('confirmed');
    expect(JSON.parse(String(calls[2][1]?.body))).toEqual({ target_draft_version: 1 });
    expect(await api.remove(asset)).toEqual({ status: 'confirmed', value: undefined });

    const nullRollback = createPageAssetsClient({
      fetchImpl: async (input, init): Promise<Response> => {
        if (init?.method === 'POST' && String(input).endsWith('/rollback')) {
          return Response.json({ ...receipt, page_metadata_definition: null });
        }
        return Response.json(receipt);
      },
    });
    expect(await nullRollback.restore({ asset, draftVersion: 1 })).toMatchObject({
      status: 'confirmed',
      value: { document },
    });
  });
  it.each([
    ['timeout', 0],
    ['server', 500],
    ['wrong receipt', 200],
  ])('%s is unknown and never automatically resent', async (_name, status): Promise<void> => {
    installRuntimeConfig(config);
    const fetchImpl = vi.fn<typeof fetch>(async (): Promise<Response> => {
      if (!status) {
        throw Error('timeout');
      }
      return Response.json({ ...receipt, page_metadata_id: 'wrong' }, { status });
    });
    const api = createPageAssetsClient({ fetchImpl });
    expect(
      (
        await api.save({
          target: { kind: 'existing', asset, revisionId: 'r1' },
          document,
          intent: 'saveDraft',
        })
      ).status,
    ).toBe('unknown');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('rejects conflicts and falls back to submitted draft intent when is_draft is null', async (): Promise<void> => {
    installRuntimeConfig(config);
    const api = createPageAssetsClient({
      fetchImpl: async (): Promise<Response> =>
        Response.json({ code: 'conflict' }, { status: 409 }),
    });
    expect(
      await api.save({
        target: { kind: 'existing', asset, revisionId: 'r1' },
        document,
        intent: 'saveDraft',
      }),
    ).toMatchObject({ status: 'rejected', code: 'REVISION_CONFLICT' });
    const nullDraft = createPageAssetsClient({
      fetchImpl: async (): Promise<Response> => Response.json({ ...receipt, is_draft: null }),
    });
    expect(
      await nullDraft.save({
        target: { kind: 'new', pageId: document.id },
        document,
        intent: 'saveDraft',
      }),
    ).toMatchObject({ status: 'confirmed', value: { isDraft: true } });
  });

  it('accepts save receipts with null page_metadata_definition and revision_number 0 through authoring sync', async (): Promise<void> => {
    installRuntimeConfig(config);
    const api = createPageAssetsClient({
      fetchImpl: async (): Promise<Response> =>
        Response.json({
          retCode: 'CBC.0000',
          retDesc: 'success',
          is_draft: true,
          page_id: document.id,
          page_metadata_definition: null,
          page_metadata_id: 'meta-real-1',
          revision_id: 'rev-real-1',
          revision_number: 0,
        }),
    });
    const port = createSingleSavePort(api);
    const draft = createCanvasAuthoringDraft({ ...document });
    if (!draft.ok) {
      throw Error(draft.message);
    }
    let stored: DurableAuthoringState | undefined;
    let version = 0;
    const sync = createAuthoringSync({
      initial: {
        format: 3,
        localDirty: true,
        scope: { actorId: 'user', workspaceId: 'ws', pageId: document.id },
        base: null,
        draft: draft.draft,
        queue: [],
      },
      manualSave: true,
      storage: {
        read: async (): Promise<{ version: number; value: DurableAuthoringState } | null> =>
          stored ? { version, value: structuredClone(stored) } : null,
        write: async (_scope, _v, value): Promise<number> => {
          stored = structuredClone(value);
          return ++version;
        },
      },
      port,
      identity: (): { actorId: string; workspaceId: string } => ({
        actorId: 'user',
        workspaceId: 'ws',
      }),
    });
    sync.start();
    await vi.waitFor((): void => expect(sync.snapshot().protection).toBe('protected'));
    await sync.commit();
    await vi.waitFor((): void => expect(sync.snapshot().lastSaved?.ref.revisionId).toBe('rev-real-1'));
    expect(sync.snapshot().phase).toBe('idle');
    expect(sync.snapshot().lastSaved?.revisionNumber).toBe(0);
    expect(sync.snapshot().lastSaved?.revision?.document).toEqual(document);
    sync.dispose();
  });
});

it('persists a single-attempt write and does not resend after reconnect, retry or restart', async (): Promise<void> => {
  installRuntimeConfig(config);
  const fetchImpl = vi.fn<typeof fetch>(async (): Promise<never> => {
    throw Error('connection lost');
  });
  const port = createSingleSavePort(createPageAssetsClient({ fetchImpl }));
  const draft = createCanvasAuthoringDraft({ ...document });
  if (!draft.ok) {
    throw Error(draft.message);
  }
  let stored: DurableAuthoringState | undefined;
  let version = 0;
  const storage = {
    read: async (): Promise<{ version: number; value: DurableAuthoringState } | null> =>
      stored ? { version, value: structuredClone(stored) } : null,
    write: async (_scope: unknown, _v: number, value: DurableAuthoringState): Promise<number> => {
      stored = structuredClone(value);
      return ++version;
    },
  };
  const initial: DurableAuthoringState = {
    format: 2,
    scope: {
      actorId: 'user',
      workspaceId: 'ws',
      pageId: document.id,
      resourceId: asset.resourceId,
    },
    base: { ...asset, revisionId: 'r1' },
    draft: draft.draft,
    queue: [],
  };
  const sync = createAuthoringSync({
    initial,
    storage,
    port,
    identity: (): { actorId: string; workspaceId: string } => ({
      actorId: 'user',
      workspaceId: 'ws',
    }),
  });
  sync.start();
  await vi.waitFor((): void => expect(sync.snapshot().protection).toBe('protected'));
  await sync.enqueue(draft.draft, 'publish', true, { forceOperation: true, intent: 'publish' });
  await vi.waitFor((): void => expect(sync.snapshot().phase).toBe('unknown'));
  await sync.retry();
  sync.setOnline(false);
  sync.setOnline(true);
  sync.dispose();
  const reopened = createAuthoringSync({
    initial: requireFixtureValue(stored, '持久化工作副本'),
    restoredVersion: version,
    storage,
    port,
    identity: (): { actorId: string; workspaceId: string } => ({
      actorId: 'user',
      workspaceId: 'ws',
    }),
  });
  reopened.start();
  await reopened.retry();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(reopened.snapshot().phase).toBe('unknown');
  reopened.dispose();
});

const wireVectors: {
  successCodes: string[];
  unknownHttp: number[];
  rejectedHttp: Array<{ status: number; code: string }>;
} = JSON.parse(
  readFileSync('apps/platform/tests/fixtures/java-page-assets.json', 'utf8'),
);
it.each(wireVectors.successCodes)(
  'accepts shared Java success vector %s',
  async (retCode): Promise<void> => {
    installRuntimeConfig(config);
    const api = createPageAssetsClient({
      fetchImpl: async (): Promise<Response> => Response.json({ ...receipt, retCode }),
    });
    expect(
      (
        await api.save({
          target: { kind: 'new', pageId: document.id },
          document,
          intent: 'saveDraft',
        })
      ).status,
    ).toBe('confirmed');
  },
);
it.each(wireVectors.unknownHttp)(
  'classifies shared Java status %s as unknown',
  async (status): Promise<void> => {
    installRuntimeConfig(config);
    const api = createPageAssetsClient({
      fetchImpl: async (): Promise<Response> => Response.json({}, { status }),
    });
    expect(
      (
        await api.save({
          target: { kind: 'new', pageId: document.id },
          document,
          intent: 'saveDraft',
        })
      ).status,
    ).toBe('unknown');
  },
);

it('never replaces injected asset-only configuration with local development defaults', async (): Promise<void> => {
  const { installLocalDevRuntimeConfig, readPageAssetsRuntimeConfig } =
    await import('../src/lib/runtime-config');
  installRuntimeConfig(config);
  installLocalDevRuntimeConfig();
  expect(readPageAssetsRuntimeConfig()).toEqual(config);
});

it('keeps uncertain restore operations stopped across a new controller', async (): Promise<void> => {
  const { createAssetManagement } = await import('../src/lib/page-assets/management');
  type Action = import('../src/lib/page-assets/management').ActionRecord;
  installRuntimeConfig(config);
  let saved: Action | undefined;
  let version = 0;
  const records = {
    read: async (): Promise<{ version: number; value: ActionRecord } | null> =>
      saved ? { version, value: saved } : null,
    write: async (_scope: unknown, _v: number, value: Action): Promise<number> => {
      saved = value;
      return ++version;
    },
  };
  const drafts = { read: async (): Promise<null> => null, write: async (): Promise<number> => 1 };
  const api = createPageAssetsClient({
    fetchImpl: async (): Promise<never> => {
      throw Error('timeout');
    },
  });
  const restore = vi.spyOn(api, 'restore');
  expect((await createAssetManagement(api, records, drafts).restore(asset, 1)).status).toBe('unknown');
  expect((await createAssetManagement(api, records, drafts).restore(asset, 1)).status).toBe('unknown');
  expect(restore).toHaveBeenCalledTimes(1);
});

it('allows direct page removal despite dirty drafts, busy workbench, or prior unknown records, and clears local storage on confirmation', async (): Promise<void> => {
  const { createAssetManagement } = await import('../src/lib/page-assets/management');
  type Action = import('../src/lib/page-assets/management').ActionRecord;
  installRuntimeConfig(config);
  const removeRecord = vi.fn(async (): Promise<void> => {});
  const removeDraft = vi.fn(async (): Promise<void> => {});
  const records = {
    read: async (): Promise<{ version: number; value: Action }> => ({
      version: 1,
      value: { status: 'unknown', action: 'remove' },
    }),
    write: vi.fn(async (): Promise<number> => 2),
    remove: removeRecord,
  };
  const drafts = {
    read: async (): Promise<{ version: number; value: DurableAuthoringState }> => ({
      version: 1,
      value: {
        format: 3,
        localDirty: true,
        scope: { actorId: 'user', workspaceId: 'ws', ...asset },
        base: { ...asset, revisionId: 'r1' },
        draft: {} as DurableAuthoringState['draft'],
        queue: [{} as DurableAuthoringState['queue'][number]],
      },
    }),
    write: vi.fn(async (): Promise<number> => 2),
    remove: removeDraft,
  };
  let attempt = 0;
  const api = createPageAssetsClient({
    fetchImpl: async (): Promise<Response> => {
      attempt += 1;
      if (attempt === 1) {
        throw Error('timeout');
      }
      return new Response(null, { status: 204 });
    },
  });
  const remove = vi.spyOn(api, 'remove');
  const blockedWorkSession = (): boolean => false;
  const first = await createAssetManagement(
    api,
    records,
    drafts,
    undefined,
    blockedWorkSession,
  ).remove(asset);
  expect(first.status).toBe('unknown');
  expect(removeDraft).not.toHaveBeenCalled();
  expect(removeRecord).not.toHaveBeenCalled();

  const second = await createAssetManagement(
    api,
    records,
    drafts,
    undefined,
    blockedWorkSession,
  ).remove(asset);
  expect(second).toMatchObject({ status: 'confirmed' });
  expect(remove).toHaveBeenCalledTimes(2);
  expect(removeDraft).toHaveBeenCalledWith(expect.objectContaining(asset));
  expect(removeRecord).toHaveBeenCalledWith(
    expect.objectContaining({ ...asset, channel: 'management' }),
  );
  expect(records.write).not.toHaveBeenCalled();
});

it('executes management requests without frontend identity pre-check when pageMetadataBaseUrl is present', async (): Promise<void> => {
  const { createAssetManagement } = await import('../src/lib/page-assets/management');
  installRuntimeConfig({ pageMetadataBaseUrl: config.pageMetadataBaseUrl, dqeEndpoint: '' });
  let version = 0;
  const records = {
    read: async (): Promise<null> => null,
    write: async (): Promise<number> => ++version,
  };
  const api = createPageAssetsClient({
    fetchImpl: async (): Promise<Response> => new Response(null, { status: 204 }),
  });
  const remove = vi.spyOn(api, 'remove');
  const result = await createAssetManagement(api, records, {
    read: async (): Promise<null> => null,
    write: async (): Promise<number> => 1,
  }).remove(asset);
  expect(result).toMatchObject({ status: 'confirmed' });
  expect(remove).toHaveBeenCalledTimes(1);
});

it('keeps Java wire fields inside the adapter', async (): Promise<void> => {
  const { readdirSync } = await import('node:fs');
  const root = 'apps/platform/src';
  const sources = readdirSync(root, { recursive: true, withFileTypes: true });
  for (const entry of sources) {
    if (!entry.isFile() || !/\.(?:ts|svelte)$/.test(entry.name)) {
      continue;
    }
    const file = `${entry.parentPath}/${entry.name}`;
    if (file.endsWith('/page-assets/java-adapter.ts')) {
      continue;
    }
    expect(readFileSync(file, 'utf8'), file).not.toMatch(
      /user-page-metadata|base_revision_id|page_metadata_definition/,
    );
  }
});

it('replaces the local confirmed projection after rollback even when revision numbering decreases', async (): Promise<void> => {
  const { createAssetManagement } = await import('../src/lib/page-assets/management');
  installRuntimeConfig(config);
  const api = createPageAssetsClient({
    fetchImpl: async (): Promise<Response> =>
      Response.json({ ...receipt, revision_id: 'restored', revision_number: 1 }),
  });
  const write = vi.fn(async (): Promise<number> => 1);
  const result = await createAssetManagement(
    api,
    { read: async (): Promise<null> => null, write: async (): Promise<number> => 1 },
    { read: async (): Promise<null> => null, write },
  ).restore(asset, 1);
  expect(result.status).toBe('confirmed');
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining(asset),
    0,
    expect.objectContaining({
      base: { ...asset, revisionId: 'restored' },
      confirmed: expect.objectContaining({ revisionNumber: 1 }),
    }),
  );
});

it('preserves the AI receipt across repeated reopenings with an eventually consistent GET', async (): Promise<void> => {
  installRuntimeConfig(config);
  const api = createPageAssetsClient({
    fetchImpl: async (): Promise<Response> =>
      Response.json({ ...receipt, revision_id: 'r1', revision_number: 1 }),
  });
  const records = new Map<string, { version: number; value: DurableAuthoringState }>();
  const storage = {
    read: async (
      scope: unknown,
    ): Promise<{ version: number; value: DurableAuthoringState } | null> =>
      structuredClone(records.get(JSON.stringify(scope)) ?? null),
    write: async (
      scope: unknown,
      version: number,
      value: DurableAuthoringState,
    ): Promise<number> => {
      records.set(JSON.stringify(scope), { version: version + 1, value: structuredClone(value) });
      return version + 1;
    },
  };
  const create = (): ReturnType<typeof createAuthoringCoordinator> => {
    const coordinator = createAuthoringCoordinator({
      identity: (): { actorId: string; workspaceId: string } => ({
        actorId: 'user',
        workspaceId: 'ws',
      }),
      port: {
        assets: api,
        capabilities: { ...confirmedPageAssetCapabilities, currentRead: true },
        getLatest: async (): Promise<PageRevision> => api.read(asset),
        getRevision: async (): Promise<PageRevision> => api.read(asset),
        saveRevision: async (): Promise<never> => {
          throw Error('must not save AI output');
        },
      },
    });
    coordinator.enableAutoSync({ storage, port: createSingleSavePort(api) });
    return coordinator;
  };
  const first = create();
  await first.load(document.id, { resourceId: asset.resourceId });
  await vi.waitFor((): void => expect(first.snapshot().sync?.protection).toBe('protected'));
  const updated = structuredClone(document);
  updated.meta = { description: 'AI updated' };
  expect(
    first.acceptSavedDraft({
      draftId: 'saved',
      ref: { ...asset, revisionId: 'r2' },
      document: updated,
      revisionNumber: 2,
      isDraft: true,
    }),
  ).toBe(true);
  await vi.waitFor((): void => expect(first.snapshot().sync?.protection).toBe('protected'));
  first.dispose();
  for (let i = 0; i < 2; i++) {
    const reopened = create();
    await reopened.load(document.id, { resourceId: asset.resourceId });
    await vi.waitFor((): void => expect(reopened.snapshot().sync?.protection).toBe('protected'));
    expect(reopened.snapshot().ref?.revisionId).toBe('r2');
    expect(reopened.snapshot().draft?.pageDocument.meta).toMatchObject({
      description: 'AI updated',
    });
    reopened.dispose();
  }
});

import type { PageRevision } from '../src/lib/page-assets/contract';
import { expect, it, vi } from 'vitest';
import type { PageDocument } from '@metriccanvas/page';
import { createPageAssetsClient } from '../src/lib/page-assets/java-adapter';
import { createPageInfoPort } from '../src/lib/page-assets/info';
import {
  infoChanges,
  normalizeAccessPathInput,
  stripLeadingSlash,
  validateInfo,
} from '../src/lib/page-assets/info-edit';
import {
  createAuthoringCoordinator,
  confirmedPageAssetCapabilities,
} from '../src/lib/workbench/session/authoring-coordinator';
import { createCanvasAuthoringDraft } from '../src/lib/workbench/editing/document-edit';

it('direct title updates preserve published state and do not submit unsaved canvas changes', async (): Promise<void> => {
  let document: PageDocument = {
    schemaVersion: '6.5',
    id: 'p',
    layout: 'dashboard',
    meta: { title: '旧页名' },
    dataSources: {},
    sections: [
      {
        id: 's',
        components: [
          { id: 't', type: 'text', layout: { span: 12 }, props: { body: '服务端正文' } },
        ],
      },
    ],
  };
  let number = 1;
  const writes: unknown[] = [];
  const assets = createPageAssetsClient({
    readConfig: (): {
      dqeEndpoint: string;
      pageMetadataBaseUrl: string;
      authToken: string;
      operatorId: string;
      workspaceId: string;
    } => ({
      dqeEndpoint: '',
      pageMetadataBaseUrl: 'https://assets',
      authToken: 'fixture',
      operatorId: 'a',
      workspaceId: 'w',
    }),
    fetchImpl: async (_input, init): Promise<Response> => {
      if (init?.method === 'PUT') {
        const body: { page_metadata_definition: PageDocument; is_draft: boolean } = JSON.parse(
          String(init.body),
        );
        writes.push(body);
        expect(body.is_draft).toBe(false);
        document = body.page_metadata_definition;
        number++;
      }
      return Response.json({
        retCode: 'CBC.0000',
        page_id: 'p',
        page_metadata_id: 'r',
        revision_id: `v${number}`,
        revision_number: number,
        is_draft: false,
        page_metadata_definition: JSON.stringify(document),
      });
    },
  });
  const coordinator = createAuthoringCoordinator({
    manualSave: true,
    identity: (): { actorId: string; workspaceId: string } => ({ actorId: 'a', workspaceId: 'w' }),
    port: {
      capabilities: confirmedPageAssetCapabilities,
      getLatest: async (): Promise<PageRevision> => assets.read({ pageId: 'p', resourceId: 'r' }),
      getRevision: vi.fn(),
      saveRevision: vi.fn(),
    },
  });
  await coordinator.load('p');
  const local = structuredClone(document);
  const component = local.sections[0].components[0];
  if (component.type !== 'text') {
    throw Error('fixture');
  }
  component.props.body = '尚未保存的正文';
  const parsed = createCanvasAuthoringDraft({ ...local });
  if (!parsed.ok) {
    throw Error(parsed.message);
  }
  coordinator.replaceDraft(parsed.draft);
  const info = createPageInfoPort(assets);
  const current = await info.read({ pageId: 'p', resourceId: 'r' });
  await info.update(current, { title: '新页名' });
  const preparation = coordinator.beginPreparation();
  await preparation.rebaseTitle(await assets.read(current), '新页名');
  preparation.release();
  expect(writes).toHaveLength(1);
  expect(JSON.stringify(document)).toContain('服务端正文');
  expect(JSON.stringify(document)).not.toContain('尚未保存的正文');
  expect(JSON.stringify(coordinator.snapshot().draft)).toContain('尚未保存的正文');
  expect(coordinator.snapshot()).toMatchObject({ dirty: true, ref: { revisionId: 'v2' } });
  coordinator.dispose();
});

it('validates a page access path as an optional intra-site relative path', (): void => {
  const info = {
    pageId: 'p',
    resourceId: 'r',
    revisionId: 'v1',
    title: '页面',
    description: '说明',
  };
  expect(validateInfo({ ...info, accessPath: '/reports/monthly' })).toBe('');
  expect(validateInfo({ ...info, accessPath: '/reports/monthly?pageId=p' })).toBe('');
  expect(validateInfo({ ...info, accessPath: 'https://other.test/?pageId=p' })).not.toBe('');
  expect(validateInfo({ ...info, accessPath: '/' })).not.toBe('');
  expect(validateInfo({ ...info, accessPath: '/?pageId=p' })).not.toBe('');
  expect(validateInfo({ ...info, accessPath: '///?pageId=p' })).not.toBe('');
  expect(validateInfo({ ...info, accessPath: '/reports/../secret?pageId=p' })).not.toBe('');
  expect(validateInfo({ ...info, accessPath: '/reports/monthly ?pageId=p' })).not.toBe('');
  expect(validateInfo({ ...info, accessPath: '' })).toBe('');
  expect(validateInfo({ ...info, accessPath: '   ' })).not.toBe('');
  expect(validateInfo({ ...info, accessPath: `/${'a'.repeat(500)}?pageId=p` })).toBe('');
  expect(validateInfo({ ...info, accessPath: `/${'a'.repeat(510)}?pageId=p` })).not.toBe('');
});

it('normalizes empty accessPath in infoChanges so unchanged fields are omitted', (): void => {
  const base = {
    pageId: 'p',
    resourceId: 'r',
    revisionId: 'v1',
    title: '页面',
    description: '说明',
  };
  expect(infoChanges(base, { ...base, accessPath: '' })).toEqual({});
  expect(infoChanges({ ...base, accessPath: '' }, { ...base, accessPath: undefined })).toEqual({});
  expect(infoChanges(base, { ...base, accessPath: '/reports/monthly?pageId=p' })).toEqual({
    accessPath: '/reports/monthly?pageId=p',
  });
});

it('strips leading slashes for display and prepends one when normalizing input', (): void => {
  expect(stripLeadingSlash(undefined)).toBe('');
  expect(stripLeadingSlash('')).toBe('');
  expect(stripLeadingSlash('/reports/monthly')).toBe('reports/monthly');
  expect(stripLeadingSlash('///reports/monthly')).toBe('reports/monthly');
  expect(normalizeAccessPathInput('')).toBe('');
  expect(normalizeAccessPathInput('/')).toBe('');
  expect(normalizeAccessPathInput('///')).toBe('');
  expect(normalizeAccessPathInput('reports/monthly')).toBe('/reports/monthly');
  expect(normalizeAccessPathInput('/reports/monthly')).toBe('/reports/monthly');
});

it('reads and updates page_url via default Java page metadata API without host injection', async (): Promise<void> => {
  let document: PageDocument = {
    schemaVersion: '6.5',
    id: 'p',
    layout: 'dashboard',
    meta: { title: '页名' },
    dataSources: {},
    sections: [
      {
        id: 's',
        components: [{ id: 't', type: 'text', layout: { span: 12 }, props: { body: '正文' } }],
      },
    ],
  };
  let pageUrl: string | null = '/initial/path?pageId=p';
  let number = 1;
  let dropPageUrlInReceipt = false;
  const writes: Array<Record<string, unknown>> = [];
  const assets = createPageAssetsClient({
    readConfig: (): {
      dqeEndpoint: string;
      pageMetadataBaseUrl: string;
      authToken: string;
      operatorId: string;
      workspaceId: string;
    } => ({
      dqeEndpoint: '',
      pageMetadataBaseUrl: 'https://assets',
      authToken: 'fixture',
      operatorId: 'a',
      workspaceId: 'w',
    }),
    fetchImpl: async (_input, init): Promise<Response> => {
      if (init?.method === 'PUT') {
        const body: Record<string, unknown> = JSON.parse(String(init.body));
        writes.push(body);
        document = body.page_metadata_definition as PageDocument;
        if ('page_url' in body) {
          pageUrl = body.page_url === '' ? null : (body.page_url as string | null);
        }
        number++;
      }
      return Response.json({
        retCode: 'CBC.0000',
        page_id: 'p',
        page_metadata_id: 'r',
        revision_id: `v${number}`,
        revision_number: number,
        is_draft: true,
        ...(dropPageUrlInReceipt ? {} : { page_url: pageUrl }),
        page_metadata_definition: JSON.stringify(document),
      });
    },
  });
  const info = createPageInfoPort(assets);

  const initial = await info.read({ pageId: 'p', resourceId: 'r' });
  expect(initial.accessPath).toBe('/initial/path?pageId=p');

  // Title-only update must omit page_url so the server preserves its existing value.
  const renamed = await info.update(initial, { title: '新页名' });
  expect(writes[0]).not.toHaveProperty('page_url');
  expect(renamed.accessPath).toBe('/initial/path?pageId=p');

  // URL-only update sends page_url even when the document itself is unchanged.
  const updated = await info.update(renamed, { accessPath: '/fixed/url?pageId=p' });
  expect(writes[1]?.page_url).toBe('/fixed/url?pageId=p');
  expect(updated.accessPath).toBe('/fixed/url?pageId=p');

  // Clearing URL sends empty string and accepts null normalization in receipt.
  const cleared = await info.update(updated, { accessPath: '' });
  expect(writes[2]?.page_url).toBe('');
  expect(cleared.accessPath).toBe('');

  // Partial save receipt omitting page_url falls back to the submitted value (matches SaveReceiptFallback).
  dropPageUrlInReceipt = true;
  const echoedFallback = await info.update(cleared, { accessPath: '/missing/echo?pageId=p' });
  expect(echoedFallback.accessPath).toBe('/missing/echo?pageId=p');
});

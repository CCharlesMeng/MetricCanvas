import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { pageFilesById } from '../../../../tools/scripts/page-files.mjs';

export const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
export const platformRoot = resolve(repoRoot, 'apps/platform');

export interface TestRuntimeIdentity {
  dqeEndpoint: string;
  pageMetadataBaseUrl: string;
  authToken: string;
  operatorId: string;
  workspaceId: string;
  cftk?: string;
}

export interface MockHistoryItem {
  history_id: string;
  page_metadata_id: string;
  draft_version: number;
  comment: string;
}

export interface MockAssetRecord {
  page_metadata_id: string;
  page_id: string;
  revision_id: string;
  revision_number: number;
  is_draft: boolean;
  description: string;
  created_at: string;
  updated_at: string;
  page_metadata_definition: string;
  supported_fields?: string;
}

export interface AssetWriteEvent {
  method: 'PUT' | 'DELETE' | 'POST';
  path: string;
  baseRevisionId?: string;
  isDraft?: boolean;
  definition?: Record<string, unknown>;
}

export interface MockAssetOptions {
  records: MockAssetRecord[];
  historyByResource?: Record<string, MockHistoryItem[]>;
  failPut?: () => boolean;
  failRollback?: () => boolean;
  onWrite?: (event: AssetWriteEvent) => void;
  onList?: (state: string | null, layout: string | null) => void;
}

export function createTestIdentity(prefix: string): TestRuntimeIdentity {
  const tag = randomUUID().slice(0, 8);
  return {
    dqeEndpoint: '/fixture-dqe',
    pageMetadataBaseUrl: '/fixture-assets',
    authToken: 'fixture',
    operatorId: `${prefix}-${tag}`,
    workspaceId: `ws-${tag}`,
  };
}

export async function injectRuntimeConfig(
  target: Page | BrowserContext,
  config: Partial<TestRuntimeIdentity> & { operatorId: string; workspaceId: string },
  extraScript?: () => void,
): Promise<void> {
  const payload: TestRuntimeIdentity = {
    dqeEndpoint: config.dqeEndpoint ?? '/fixture-dqe',
    pageMetadataBaseUrl: config.pageMetadataBaseUrl ?? '/fixture-assets',
    authToken: config.authToken ?? 'fixture',
    operatorId: config.operatorId,
    workspaceId: config.workspaceId,
    ...(config.cftk ? { cftk: config.cftk } : {}),
  };
  await target.addInitScript((value): void => {
    (window as unknown as { __METRICCANVAS__: TestRuntimeIdentity }).__METRICCANVAS__ = value;
  }, payload);
  if (extraScript) {
    await target.addInitScript(extraScript);
  }
}

export function computeSupportedFields(doc: Record<string, unknown>): string {
  const metrics = new Set<string>();
  const dimensions = new Set<string>();
  const dataSources = (doc.dataSources ?? {}) as Record<
    string,
    { fields?: Record<string, { role?: string; label?: string }> }
  >;
  for (const source of Object.values(dataSources)) {
    for (const [id, field] of Object.entries(source.fields ?? {})) {
      if (field.role === 'measure') {
        metrics.add(field.label ?? id);
        continue;
      }
      if (field.role === 'dimension') {
        dimensions.add(field.label ?? id);
      }
    }
  }
  return JSON.stringify({ metrics: Array.from(metrics), dimensions: Array.from(dimensions) });
}

export function buildAssetRecord(
  doc: Record<string, unknown>,
  options: {
    resourceId?: string;
    revisionId?: string;
    revisionNumber?: number;
    isDraft?: boolean;
    description?: string;
    createdAt?: string;
    updatedAt?: string;
    includeFields?: boolean;
  } = {},
): MockAssetRecord {
  const pageId = String(doc.id ?? 'page');
  const revisionNumber = options.revisionNumber ?? 1;
  return {
    page_metadata_id: options.resourceId ?? `local-${pageId}`,
    page_id: pageId,
    revision_id: options.revisionId ?? `r${revisionNumber}-${pageId}`,
    revision_number: revisionNumber,
    is_draft: options.isDraft ?? true,
    description: options.description ?? pageId,
    created_at: options.createdAt ?? '2026-10-12T00:00:00.000Z',
    updated_at: options.updatedAt ?? '2026-10-12T00:00:00.000Z',
    page_metadata_definition: JSON.stringify(doc),
    ...(options.includeFields !== false ? { supported_fields: computeSupportedFields(doc) } : {}),
  };
}

export async function loadPlaygroundPageRecord(
  pageId: string,
  options: { isDraft?: boolean; resourceId?: string; revisionNumber?: number } = {},
): Promise<MockAssetRecord> {
  const candidates = [
    pageFilesById(resolve(repoRoot, 'pages')).get(pageId),
    resolve(repoRoot, 'tools/authoring-governance/dashboard/examples', `${pageId}.json`),
    resolve(repoRoot, 'tools/authoring-governance/report/examples', `${pageId}.json`),
  ];
  const filePath = candidates.find(
    (candidate): boolean | '' | undefined => candidate && existsSync(candidate),
  );
  if (!filePath) {
    throw new Error(`Missing playground page: ${pageId}`);
  }
  const doc = JSON.parse(await readFile(filePath, 'utf8')) as Record<string, unknown>;
  return buildAssetRecord(doc, options);
}

async function handleAssetPut(
  route: Route,
  records: MockAssetRecord[],
  index: number,
  options: MockAssetOptions,
): Promise<void> {
  if (index < 0) {
    await route.fulfill({ status: 404, json: { retCode: 'CBC.404', retMsg: 'not found' } });
    return;
  }
  const body = route.request().postDataJSON() as {
    base_revision_id?: string;
    is_draft?: boolean;
    page_metadata_definition: Record<string, unknown>;
  };
  const current = records[index];
  options.onWrite?.({
    method: 'PUT',
    path: new URL(route.request().url()).pathname,
    baseRevisionId: body.base_revision_id,
    isDraft: body.is_draft,
    definition: body.page_metadata_definition,
  });
  if (body.base_revision_id !== current.revision_id) {
    await route.fulfill({ status: 409, json: { retCode: 'CBC.409', retMsg: 'revision conflict' } });
    return;
  }
  const nextRev = current.revision_number + 1;
  records[index] = {
    ...current,
    revision_number: nextRev,
    revision_id: `r${nextRev}-${current.page_id}`,
    is_draft: body.is_draft ?? current.is_draft,
    page_metadata_definition: JSON.stringify(body.page_metadata_definition),
    supported_fields: computeSupportedFields(body.page_metadata_definition),
  };
  if (options.failPut?.()) {
    await route.abort('failed');
    return;
  }
  await route.fulfill({ json: { retCode: 'CBC.0000', ...records[index] } });
}

async function handleAssetMutation(
  route: Route,
  url: URL,
  options: MockAssetOptions,
): Promise<boolean> {
  const { records } = options;
  const method = route.request().method();
  if (method === 'DELETE') {
    const resource = url.pathname.split('/').at(-1) ?? '';
    const index = records.findIndex((item): boolean => item.page_metadata_id === resource);
    if (index >= 0) {
      options.onWrite?.({ method: 'DELETE', path: url.pathname });
      records.splice(index, 1);
    }
    await route.fulfill({ status: 204 });
    return true;
  }
  if (method === 'PUT') {
    const resource = url.pathname.split('/').at(-1) ?? '';
    const index = records.findIndex((item): boolean => item.page_metadata_id === resource);
    await handleAssetPut(route, records, index, options);
    return true;
  }
  if (method === 'POST' && url.pathname.endsWith('/rollback')) {
    const resource = url.pathname.split('/').at(-2) ?? '';
    const index = records.findIndex((item): boolean => item.page_metadata_id === resource);
    if (options.failRollback?.() || index < 0) {
      await route.fulfill({ status: 500, json: { retCode: 'CBC.500' } });
      return true;
    }
    options.onWrite?.({ method: 'POST', path: url.pathname });
    const nextRev = records[index].revision_number + 1;
    records[index] = {
      ...records[index],
      revision_number: nextRev,
      revision_id: `r${nextRev}-${records[index].page_id}`,
      is_draft: true,
    };
    await route.fulfill({ json: { retCode: 'CBC.0000', ...records[index] } });
    return true;
  }
  return false;
}

export function collectDqeErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message): void => {
    if (message.type() === 'error' && message.text().includes('[MetricCanvas][DQE_')) {
      errors.push(message.text());
    }
  });
  return errors;
}

export async function installEmptyDqe(page: Page): Promise<void> {
  await page.route('**/fixture-dqe**', async (route): Promise<void> => {
    const payload: { dsl_list: unknown[] } = route.request().postDataJSON();
    const results = payload.dsl_list.map(
      (): { code: string; data: never[]; total_count: number } => ({
        code: 'SUCCESS',
        data: [],
        total_count: 0,
      }),
    );
    await route.fulfill({ json: { retCode: 'CBC.0000', retDesc: null, results } });
  });
}

export async function installAssetRoutes(
  target: Page | BrowserContext,
  options: MockAssetOptions,
  urlPattern: string | RegExp = /\/fixture-assets\/(?:user-page-metadata|query-page-metadata-for-edit)/,
): Promise<void> {
  await target.route(urlPattern, async (route): Promise<void> => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/query-page-metadata-for-edit')) {
      const resource = url.searchParams.get('page_metadata_id') ?? '';
      const found = options.records.find((item): boolean => item.page_metadata_id === resource);
      if (found) {
        await route.fulfill({ json: { retCode: 'CBC.0000', ...found } });
        return;
      }
      await route.fulfill({ status: 404, json: { retCode: 'CBC.404', retMsg: 'not found' } });
      return;
    }
    if (url.pathname.endsWith('/history')) {
      const historyResource = url.pathname.split('/').at(-2) ?? '';
      await route.fulfill({
        json: {
          retCode: 'CBC.0000',
          history_list: options.historyByResource?.[historyResource] ?? [],
        },
      });
      return;
    }
    if (await handleAssetMutation(route, url, options)) {
      return;
    }
    const resource = url.pathname.split('/').at(-1) ?? '';
    const found = options.records.find((item): boolean => item.page_metadata_id === resource);
    if (found) {
      await route.fulfill({ json: { retCode: 'CBC.0000', ...found } });
      return;
    }
    const state = url.searchParams.get('isDraft');
    const layout = url.searchParams.get('layout');
    options.onList?.(state, layout);
    const visible = options.records.filter(
      (item): boolean => state === null || item.is_draft === (state === 'true'),
    );
    await route.fulfill({
      json: { retCode: 'CBC.0000', total: visible.length, page_metadata_list: visible },
    });
  });
}

export interface StableSaveReceipt {
  status: 'saved';
  operationId: string;
  base: { pageId: string; revisionId: string; resourceId: string } | null;
  ref: { pageId: string; revisionId: string; resourceId: string };
  revisionNumber: number;
  contentHash: string;
  canonicalization: string;
}

export function buildSaveReceipt(
  command: {
    pageId?: string;
    base: { pageId: string; revisionId: string; resourceId: string } | null;
    context: { operationId: string };
    document: Record<string, unknown>;
  },
  revisionId: string,
  revisionNumber: number,
  resourceIdFallback = 'fixture-resource',
): StableSaveReceipt {
  const pageId = String(command.pageId ?? command.document.id ?? 'fixture-page');
  const resourceId = command.base?.resourceId ?? resourceIdFallback;
  const contentHash = createHash('sha256').update(JSON.stringify(command.document)).digest('hex');
  return {
    status: 'saved',
    operationId: command.context.operationId,
    base: command.base,
    ref: { pageId, revisionId, resourceId },
    revisionNumber,
    contentHash,
    canonicalization: 'fixture-json/1',
  };
}

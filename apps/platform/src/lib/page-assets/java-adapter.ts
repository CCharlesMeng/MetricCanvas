import { validate, type PageDocument } from '@metriccanvas/page';
import {
  PageAssetsError,
  type PageRevision,
  type PageListItem,
  type SavePageRevision,
  type AssetLayout,
  type AssetRef,
  type AssetSummary,
  type DraftHistoryEntry,
  type SaveAsset,
  type PageAssets,
  type MutationOutcome,
} from './contract';
import { serializePlatformError } from './error-guidance';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import {
  MISSING_RUNTIME_CONFIG_MESSAGE,
  readPageAssetsRuntimeConfig,
  type InjectedRuntimeConfig,
} from '../runtime-config';

const PAGE_SIZE = 1000;
const HISTORY_UNAVAILABLE = '当前页面资产接口只支持目录与当前修订，尚未开放历史修订读取。';
const AUTH_FAILURE_CODES = new Set(['UNAUTHENTICATED', 'DQE_AUTH_REQUIRED', 'AUTH_REQUIRED']);

interface ProviderPageMetadata {
  is_draft?: unknown;
  layout?: unknown;
  page_metadata_id?: unknown;
  page_id?: unknown;
  page_url?: unknown;
  revision_id?: unknown;
  revision_number?: unknown;
  page_metadata_definition?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
}

interface ProviderListResponse extends Record<string, unknown> {
  page_metadata_list?: unknown;
  total?: unknown;
}

/** Optional directory projection: malformed summaries must not hide valid assets. */
function draftState(flag: unknown): 'draft' | 'published' | 'unknown' {
  if (flag === true) {
    return 'draft';
  }
  return flag === false ? 'published' : 'unknown';
}

function supportedFieldsOf(value: unknown): { metrics: string[]; dimensions: string[] } | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const labels = (items: unknown): string[] | null => {
      if (!Array.isArray(items)) {
        return null;
      }
      const result: string[] = [];
      for (const item of items as readonly unknown[]) {
        let label: unknown;
        if (typeof item === 'string') {
          label = item;
        } else if (item && typeof item === 'object') {
          const field: { label?: unknown; name?: unknown; id?: unknown } = item;
          label = field.label ?? field.name ?? field.id;
        } else {
          label = null;
        }
        if (typeof label !== 'string' || !label.trim()) {
          return null;
        }
        result.push(label.trim());
      }
      return [...new Set(result)];
    };
    const metrics = labels(record.metrics);
    const dimensions = labels(record.dimensions);
    return metrics && dimensions ? { metrics, dimensions } : null;
  } catch {
    return null;
  }
}

interface PageDetails {
  revision: PageRevision;
  revisions: PageRevision[];
  historyUnavailable: string;
}

interface PageAssetsClient extends PageAssets {
  listPages: (
    signal?: AbortSignal,
  ) => Promise<{ pages: PageListItem[]; nextPageId: string | null }>;
  getLatest: (pageId: string, signal?: AbortSignal) => Promise<PageRevision>;
  getRevision: (pageId: string, revisionId: string, signal?: AbortSignal) => Promise<PageRevision>;
  getDetails: (pageId: string) => Promise<PageDetails>;
  saveRevision: (pageId: string, command: SavePageRevision) => Promise<PageRevision>;
}

function isAuthFailureCode(payload: Record<string, unknown> | null): boolean {
  if (!payload) {
    return false;
  }
  const code = typeof payload.code === 'string' ? payload.code : undefined;
  const retCode = typeof payload.retCode === 'string' ? payload.retCode : undefined;
  return (
    (code !== undefined && AUTH_FAILURE_CODES.has(code)) ||
    (retCode !== undefined && AUTH_FAILURE_CODES.has(retCode))
  );
}

function checkedPayload(
  response: Response,
  payload: Record<string, unknown> | null,
  requestLogin?: () => void,
): Record<string, unknown> {
  if (response.status === 401 || response.status === 419) {
    requestLogin?.();
    throw new DqeGatewayError('DQE_AUTH_REQUIRED', '需要登录后才能访问页面资产(401)');
  }
  if (!response.ok) {
    if (isAuthFailureCode(payload)) {
      requestLogin?.();
    }
    throw providerError(payload, response.status);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PageAssetsError(
      'PAGE_ASSETS_RESPONSE_ERROR',
      '页面资产返回无效响应',
      response.status,
    );
  }
  if (typeof payload.retCode !== 'string') {
    throw new PageAssetsError(
      'PAGE_ASSETS_RESPONSE_ERROR',
      '页面资产返回缺少 retCode',
      response.status,
    );
  }
  // The YAML uses CBC.0000; retain the previously deployed string code during rollout.
  if (payload.retCode !== 'CBC.0000' && payload.retCode !== '0') {
    if (isAuthFailureCode(payload)) {
      requestLogin?.();
    }
    throw providerError(payload, response.status);
  }
  return payload;
}

function definitionSummaryOf(value: unknown): {
  title?: string;
  titleIsBound?: boolean;
  description?: string;
} {
  let doc: unknown = value;
  if (typeof value === 'string') {
    if (!value.trim()) {
      return {};
    }
    try {
      doc = JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return {};
  }
  const meta = (doc as { meta?: unknown }).meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return {};
  }
  const record = meta as { title?: unknown; description?: unknown };
  return {
    ...(typeof record.title === 'string' ? { title: record.title } : {}),
    ...(typeof record.title === 'object' && record.title !== null ? { titleIsBound: true } : {}),
    ...(typeof record.description === 'string' ? { description: record.description } : {}),
  };
}

function assetSummaryOf(item: Record<string, unknown>): AssetSummary {
  const def = definitionSummaryOf(item.page_metadata_definition);
  const itemDescription = typeof item.description === 'string' ? item.description : '';
  return {
    resourceId: requiredString(item.page_metadata_id, 'page_metadata_id'),
    pageId: requiredString(item.page_id, 'page_id'),
    ...(def.title !== undefined ? { title: def.title } : {}),
    ...(def.titleIsBound ? { titleIsBound: true } : {}),
    ...(typeof item.page_url === 'string' || item.page_url === null
      ? { pageUrl: item.page_url }
      : {}),
    revisionId: requiredString(item.revision_id, 'revision_id'),
    revisionNumber: providerRevisionNumber(item),
    state: draftState(item.is_draft),
    description: itemDescription || (def.description ?? ''),
    updatedAt: typeof item.updated_at === 'string' ? item.updated_at : '',
    createdAt: typeof item.created_at === 'string' ? item.created_at : '',
    supportedFields: supportedFieldsOf(item.supported_fields),
  };
}

function historyEntryOf(item: Record<string, unknown>, asset: AssetRef): DraftHistoryEntry {
  const hasResourceId =
    typeof item.page_metadata_id === 'string' && item.page_metadata_id.length > 0;
  if (hasResourceId && item.page_metadata_id !== asset.resourceId) {
    throw new PageAssetsError('PAGE_ASSETS_RESPONSE_ERROR', '草稿历史资源不匹配。', 200);
  }
  const rawVersion = item.draft_version;
  const draftVersion = rawVersion ?? 0;
  if (!Number.isInteger(draftVersion) || Number(draftVersion) < 0) {
    throw new PageAssetsError('PAGE_ASSETS_RESPONSE_ERROR', '草稿历史版本无效。', 200);
  }
  return {
    historyId: requiredString(item.history_id, 'history_id'),
    draftVersion: Number(draftVersion),
    createdBy: typeof item.created_by === 'string' ? item.created_by : '',
    createdAt: typeof item.created_at === 'string' ? item.created_at : '',
    comment: typeof item.comment === 'string' ? item.comment : '',
    description: typeof item.description === 'string' ? item.description : '',
  };
}

function validatedSavePageId(command: SaveAsset): string {
  assertDocument(command.document, 400);
  const pageId =
    command.target.kind === 'new' ? command.target.pageId : command.target.asset.pageId;
  if (
    command.document.id !== pageId ||
    (command.target.kind === 'new' && command.intent !== 'saveDraft')
  ) {
    throw new PageAssetsError('INVALID_INPUT', '保存目标不匹配。', 400);
  }
  if (command.target.kind === 'existing' && !command.target.revisionId) {
    throw new PageAssetsError('INVALID_INPUT', '缺少基线修订。', 400);
  }
  return pageId;
}

interface SaveReceiptFallback {
  document: PageDocument;
  isDraft: boolean;
  pageUrl?: string | null;
  revisionId?: string;
}

function optionalPageUrl(pageUrl?: string | null): { pageUrl?: string | null } {
  return pageUrl === undefined ? {} : { pageUrl };
}

function optionalWirePageUrl(pageUrl?: string | null): { page_url?: string | null } {
  return pageUrl === undefined ? {} : { page_url: pageUrl };
}

function resolvePageUrl(raw: unknown, fallback?: SaveReceiptFallback): { pageUrl?: string | null } {
  if (typeof raw === 'string' || raw === null) {
    return { pageUrl: raw };
  }
  return optionalPageUrl(fallback?.pageUrl);
}

function buildSaveFallback(command: SavePageRevision): SaveReceiptFallback {
  return {
    document: command.document as PageDocument,
    isDraft: command.isDraft ?? true,
    ...optionalPageUrl(command.pageUrl),
    ...(command.baseRevisionId ? { revisionId: command.baseRevisionId } : {}),
  };
}

function stripLayoutFromDefinition(
  document: PageDocument | Record<string, unknown>,
): Record<string, unknown> {
  const { layout: _layout, ...definition } = document as Record<string, unknown>;
  return definition;
}

function isAssetLayout(value: unknown): value is AssetLayout {
  return value === 'dashboard' || value === 'report';
}

function hydrateWireLayout(
  document: PageDocument,
  wireLayout: unknown,
  fallback?: SaveReceiptFallback,
  defaultLayout?: AssetLayout,
): PageDocument {
  const legacyLayoutForm = (document as { layoutForm?: unknown }).layoutForm;
  if (document.layout !== undefined || legacyLayoutForm !== undefined) {
    return document;
  }
  const fallbackLayout = fallback?.document.layout;
  let resolved: AssetLayout | undefined;
  if (isAssetLayout(wireLayout)) {
    resolved = wireLayout;
  } else if (isAssetLayout(fallbackLayout)) {
    resolved = fallbackLayout;
  } else {
    resolved = defaultLayout;
  }
  return resolved ? { ...document, layout: resolved } : document;
}

function collectionUrl(config: InjectedRuntimeConfig): string {
  const base = config.pageMetadataBaseUrl.replace(/\/+$/, '');
  return base.endsWith('/user-page-metadata') ? base : `${base}/user-page-metadata`;
}

function editLookupUrl(config: InjectedRuntimeConfig, resourceId: string): string {
  const base = config.pageMetadataBaseUrl.replace(/\/+$/, '');
  const serviceBase = base.endsWith('/user-page-metadata')
    ? base.slice(0, -'/user-page-metadata'.length)
    : base;
  const query = new URLSearchParams({ page_metadata_id: resourceId });
  return `${serviceBase}/query-page-metadata-for-edit?${query}`;
}

function resourceUrl(config: InjectedRuntimeConfig, asset: AssetRef): string {
  if (!asset.resourceId || !asset.pageId) {
    throw new PageAssetsError('INVALID_INPUT', '页面资源标识缺失。', 400);
  }
  return `${collectionUrl(config)}/${encodeURIComponent(asset.resourceId)}`;
}

interface PageAssetsClientOptions {
  fetchImpl?: typeof fetch;
  readConfig?: () => InjectedRuntimeConfig | null;
  requestLogin?: () => void;
}

class JavaPageAssetsClient {
  private readonly fetchImpl: typeof fetch;
  private readonly readConfig: () => InjectedRuntimeConfig | null;
  private readonly requestLogin?: () => void;

  constructor({
    fetchImpl = fetch,
    readConfig = readPageAssetsRuntimeConfig,
    requestLogin,
  }: PageAssetsClientOptions = {}) {
    this.fetchImpl = fetchImpl;
    this.readConfig = readConfig;
    this.requestLogin = requestLogin;
  }

  private requireConfig(): InjectedRuntimeConfig {
    const config = this.readConfig();
    if (!config) {
      throw new DqeGatewayError('DQE_CONFIG_ERROR', MISSING_RUNTIME_CONFIG_MESSAGE);
    }
    return config;
  }

  private async request(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    config: InjectedRuntimeConfig,
    { body, signal }: { body?: unknown; signal?: AbortSignal } = {},
  ): Promise<Record<string, unknown>> {
    const headers = new Headers({
      accept: 'application/json',
    });
    if (config.cftk) {
      headers.set('cftk', config.cftk);
    }
    if (body !== undefined) {
      headers.set('content-type', 'application/json');
    }
    const response = await this.fetchImpl(url, {
      method,
      redirect: 'error',
      headers,
      credentials: 'include',
      ...(signal ? { signal } : {}),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (method === 'DELETE' && response.status === 204) {
      return {};
    }
    const payload = (await response.json().catch((): null => null)) as Record<
      string,
      unknown
    > | null;
    return checkedPayload(response, payload, this.requestLogin);
  }

  private async listRecords(
    config: InjectedRuntimeConfig,
    signal?: AbortSignal,
  ): Promise<ProviderPageMetadata[]> {
    const records: ProviderPageMetadata[] = [];
    let pageNo = 1;
    let hasMore = true;
    while (hasMore) {
      const query = new URLSearchParams({
        pageNo: String(pageNo),
        pageSize: String(PAGE_SIZE),
        needDefinition: 'false',
        layout: 'dashboard',
      });
      const payload = (await this.request('GET', `${collectionUrl(config)}?${query}`, config, {
        signal,
      })) as ProviderListResponse;
      const list = payload.page_metadata_list ?? [];
      if (!Array.isArray(list)) {
        throw new PageAssetsError(
          'PAGE_ASSETS_RESPONSE_ERROR',
          '页面资产返回的目录缺少 page_metadata_list',
          200,
        );
      }
      records.push(...(list as ProviderPageMetadata[]));
      const total = typeof payload.total === 'number' ? payload.total : records.length;
      hasMore = records.length < total && list.length >= PAGE_SIZE;
      pageNo += 1;
    }
    return records;
  }

  private async findRecord(
    pageId: string,
    config: InjectedRuntimeConfig,
    signal?: AbortSignal,
  ): Promise<{ record: ProviderPageMetadata; metadataId: string }> {
    const matches = (await this.listRecords(config, signal)).filter(
      (item): boolean => item.page_id === pageId,
    );
    if (matches.length > 1) {
      throw new PageAssetsError(
        'AMBIGUOUS_RESOURCE',
        '同一页面有多个资源，请从目录选择具体记录。',
        409,
      );
    }
    const record = matches[0];
    if (!record) {
      throw new PageAssetsError('PAGE_NOT_FOUND', `页面不存在:${pageId}`, 404);
    }
    return { record, metadataId: requiredString(record.page_metadata_id, 'page_metadata_id') };
  }

  private async readCurrent(pageId: string, signal?: AbortSignal): Promise<PageRevision> {
    const config = this.requireConfig();
    const { metadataId } = await this.findRecord(pageId, config, signal);
    const payload = await this.request(
      'GET',
      `${collectionUrl(config)}/${encodeURIComponent(metadataId)}`,
      config,
      { signal },
    );
    return revisionOf(payload, pageId, metadataId);
  }

  private async mutate<T>(action: () => Promise<T>): Promise<MutationOutcome<T>> {
    try {
      return { status: 'confirmed', value: await action() };
    } catch (error) {
      return classifyAssetMutationError(error);
    }
  }

  listPages = async (
    signal?: AbortSignal,
  ): Promise<{ pages: PageListItem[]; nextPageId: string | null }> => {
    const config = this.requireConfig();
    const records = await this.listRecords(config, signal);
    const latestByPage = new Map<string, ProviderPageMetadata>();
    for (const record of records) {
      const pageId = requiredString(record.page_id, 'page_id');
      const existing = latestByPage.get(pageId);
      if (!existing || providerRevisionNumber(record) > providerRevisionNumber(existing)) {
        latestByPage.set(pageId, record);
      }
    }
    return {
      pages: [...latestByPage.entries()].map(([pageId, record]): PageListItem => ({
        pageId,
        latestRevision:
          typeof record.revision_id === 'string' ? { revisionId: record.revision_id } : null,
        publishedRevision:
          record.is_draft === false && typeof record.revision_id === 'string'
            ? { revisionId: record.revision_id }
            : null,
        visibility: 'visible',
      })),
      nextPageId: null,
    };
  };

  getLatest = (pageId: string, signal?: AbortSignal): Promise<PageRevision> => {
    return this.readCurrent(pageId, signal);
  };

  getRevision = async (
    pageId: string,
    revisionId: string,
    signal?: AbortSignal,
  ): Promise<PageRevision> => {
    const revision = await this.readCurrent(pageId, signal);
    if (revision.revisionId !== revisionId) {
      throw new PageAssetsError(
        'REVISION_NOT_FOUND',
        `当前页面资产接口无法读取历史修订:${revisionId}`,
        404,
      );
    }
    return revision;
  };

  getDetails = async (pageId: string): Promise<PageDetails> => {
    const revision = await this.readCurrent(pageId);
    return { revision, revisions: [revision], historyUnavailable: HISTORY_UNAVAILABLE };
  };

  saveRevision = async (pageId: string, command: SavePageRevision): Promise<PageRevision> => {
    const config = this.requireConfig();
    const collection = collectionUrl(config);
    const fallback = buildSaveFallback(command);
    const definition = stripLayoutFromDefinition(command.document);
    if (command.baseRevisionId === null) {
      const createdPayload = await this.request('POST', collection, config, {
        body: {
          page_id: pageId,
          layout: 'dashboard',
          page_metadata_definition: definition,
          is_draft: fallback.isDraft,
          ...optionalWirePageUrl(command.pageUrl),
        },
      });
      return revisionOf(createdPayload, pageId, undefined, fallback);
    }
    const metadataId = command.resourceId ?? (await this.findRecord(pageId, config)).metadataId;
    const payload = await this.request(
      'PUT',
      `${collection}/${encodeURIComponent(metadataId)}`,
      config,
      {
        body: {
          layout: 'dashboard',
          page_metadata_definition: definition,
          base_revision_id: command.baseRevisionId,
          is_draft: fallback.isDraft,
          ...optionalWirePageUrl(command.pageUrl),
          ...(command.comment === undefined ? {} : { comment: command.comment }),
        },
      },
    );
    return revisionOf(payload, pageId, metadataId, fallback);
  };

  list: PageAssets['list'] = async (
    input,
    signal,
  ): Promise<{ items: AssetSummary[]; total: number }> => {
    const config = this.requireConfig();
    const query = new URLSearchParams({
      pageNo: String(input.page),
      pageSize: String(input.pageSize),
      needDefinition: input.includeDefinition ? 'true' : 'false',
    });
    if (input.state) {
      query.set('isDraft', String(input.state === 'draft'));
    }
    query.set('layout', input.layout ?? 'dashboard');
    const value = await this.request('GET', `${collectionUrl(config)}?${query}`, config, {
      signal,
    });
    const rawList = value.page_metadata_list ?? [];
    if (!Array.isArray(rawList)) {
      throw new PageAssetsError('PAGE_ASSETS_RESPONSE_ERROR', '目录响应无效。', 200);
    }
    const items = rawList.map(assetSummaryOf);
    const total =
      typeof value.total === 'number' && Number.isInteger(value.total) && value.total >= 0
        ? value.total
        : items.length;
    return { total, items };
  };

  resolve: PageAssets['resolve'] = async (pageId, signal): Promise<AssetRef> => {
    const { metadataId } = await this.findRecord(pageId, this.requireConfig(), signal);
    return { pageId, resourceId: metadataId };
  };

  read: PageAssets['read'] = async (asset, signal): Promise<PageRevision> => {
    if (!asset.resourceId) {
      throw new PageAssetsError('INVALID_INPUT', '页面资源标识缺失。', 400);
    }
    const config = this.requireConfig();
    const revision = revisionOf(
      await this.request('GET', editLookupUrl(config, asset.resourceId), config, { signal }),
      asset.pageId ?? null,
      asset.resourceId,
      undefined,
      'dashboard',
    );
    assertDocument(revision.document);
    return revision;
  };

  save: PageAssets['save'] = (command): Promise<MutationOutcome<PageRevision>> => {
    return this.mutate(async (): Promise<PageRevision> => {
      const pageId = validatedSavePageId(command);
      return this.saveRevision(pageId, {
        document: command.document,
        baseRevisionId: command.target.kind === 'new' ? null : command.target.revisionId,
        resourceId:
          command.target.kind === 'existing' ? command.target.asset.resourceId : undefined,
        isDraft: command.intent === 'saveDraft',
        comment: command.comment,
        ...optionalPageUrl(command.pageUrl),
        idempotencyKey: '',
      });
    });
  };

  history: PageAssets['history'] = async (asset, signal): Promise<DraftHistoryEntry[]> => {
    const config = this.requireConfig();
    const value = await this.request('GET', `${resourceUrl(config, asset)}/history`, config, {
      signal,
    });
    const rawList = value.history_list ?? [];
    if (!Array.isArray(rawList)) {
      throw new PageAssetsError('PAGE_ASSETS_RESPONSE_ERROR', '草稿历史响应无效。', 200);
    }
    return rawList.map((item: Record<string, unknown>): DraftHistoryEntry =>
      historyEntryOf(item, asset),
    );
  };

  restore: PageAssets['restore'] = ({
    asset,
    draftVersion,
  }): Promise<MutationOutcome<PageRevision>> => {
    return this.mutate(async (): Promise<PageRevision> => {
      if (!Number.isInteger(draftVersion) || draftVersion < 1) {
        throw new PageAssetsError('INVALID_INPUT', '必须选择草稿版本。', 400);
      }
      const config = this.requireConfig();
      const payload = await this.request('POST', `${resourceUrl(config, asset)}/rollback`, config, {
        body: { target_draft_version: draftVersion },
      });
      if (isBlankDefinition(payload.page_metadata_definition)) {
        return this.read(asset);
      }
      const revision = revisionOf(payload, asset.pageId, asset.resourceId, undefined, 'dashboard');
      assertDocument(revision.document);
      return revision;
    });
  };

  remove: PageAssets['remove'] = (asset): Promise<MutationOutcome<void>> => {
    return this.mutate(async (): Promise<void> => {
      const config = this.requireConfig();
      await this.request('DELETE', resourceUrl(config, asset), config);
    });
  };
}

/**
 * 静态平台的页面资产客户端。每次请求现读集成门户注入的基址与可选 cftk，
 * 直接消费 CDINL2DataBuilderService 已确认的页面元数据接口。
 */
export function createPageAssetsClient(options: PageAssetsClientOptions = {}): PageAssetsClient {
  const client = new JavaPageAssetsClient(options);
  return {
    listPages: client.listPages,
    getLatest: client.getLatest,
    getRevision: client.getRevision,
    getDetails: client.getDetails,
    saveRevision: client.saveRevision,
    list: client.list,
    resolve: client.resolve,
    read: client.read,
    save: client.save,
    history: client.history,
    restore: client.restore,
    remove: client.remove,
  };
}

function assertDocument(document: PageDocument, status = 200): void {
  if (validate(document).length) {
    throw new PageAssetsError(
      status === 400 ? 'INVALID_INPUT' : 'PAGE_ASSETS_RESPONSE_ERROR',
      '页面文档校验失败。',
      status,
    );
  }
}

function isBlankDefinition(value: unknown): boolean {
  return (
    value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
  );
}

function resolveRevisionId(
  value: unknown,
  field: string,
  expected: string | null,
  allowFallback: boolean,
  mismatchMessage: string,
): string {
  const hasValue = typeof value === 'string' && value.length > 0;
  if (!hasValue) {
    return allowFallback && expected ? expected : requiredString(value, field);
  }
  if (expected !== null && value !== expected) {
    throw new PageAssetsError('PAGE_ASSETS_RESPONSE_ERROR', mismatchMessage, 200);
  }
  return value;
}

function resolveDraftFlag(
  rawFlag: unknown,
  fallback?: SaveReceiptFallback,
): { isDraft: boolean | null } | Record<string, never> {
  if (typeof rawFlag === 'boolean') {
    return { isDraft: rawFlag };
  }
  if (fallback !== undefined) {
    return { isDraft: fallback.isDraft };
  }
  return rawFlag === null ? { isDraft: null } : {};
}

function resolveRevisionPageId(
  payloadPageId: unknown,
  document: PageDocument,
  expectedPageId: string | null,
  hasFallback: boolean,
): string {
  const hasPayloadPageId = typeof payloadPageId === 'string' && payloadPageId.length > 0;
  if (!hasPayloadPageId && expectedPageId === null) {
    return requiredString(document.id, 'page_id');
  }
  return resolveRevisionId(
    payloadPageId,
    'page_id',
    expectedPageId,
    hasFallback,
    '页面资产响应与请求的页面 ID 不一致。',
  );
}

function revisionOf(
  payload: ProviderPageMetadata,
  expectedPageId: string | null,
  expectedResourceId?: string,
  fallback?: SaveReceiptFallback,
  defaultLayout?: AssetLayout,
): PageRevision {
  const hasFallback = fallback !== undefined;
  const usedFallbackDoc = hasFallback && isBlankDefinition(payload.page_metadata_definition);
  const rawDocument = usedFallbackDoc
    ? structuredClone(fallback.document)
    : pageDocumentOf(payload.page_metadata_definition);
  const document = usedFallbackDoc
    ? rawDocument
    : hydrateWireLayout(rawDocument, payload.layout, fallback, defaultLayout);
  const pageId = resolveRevisionPageId(payload.page_id, document, expectedPageId, hasFallback);
  if (!usedFallbackDoc && document.id !== pageId) {
    throw new PageAssetsError(
      'PAGE_ASSETS_RESPONSE_ERROR',
      '页面资产响应与请求的页面 ID 不一致。',
      200,
    );
  }
  const resourceId = resolveRevisionId(
    payload.page_metadata_id,
    'page_metadata_id',
    expectedResourceId ?? null,
    hasFallback,
    '页面资产响应与请求的资源 ID 不一致。',
  );
  const revisionId =
    typeof payload.revision_id === 'string' && payload.revision_id.length > 0
      ? payload.revision_id
      : (fallback?.revisionId ?? requiredString(payload.revision_id, 'revision_id'));
  return {
    ...resolveDraftFlag(payload.is_draft, fallback),
    resourceId,
    pageId,
    ...resolvePageUrl(payload.page_url, fallback),
    revisionId,
    revisionNumber: providerRevisionNumber(payload),
    document,
    ...(typeof payload.created_at === 'string' ? { createdAt: payload.created_at } : {}),
  };
}

function pageDocumentOf(value: unknown): PageDocument {
  let document = value;
  if (typeof value === 'string') {
    try {
      document = JSON.parse(value);
    } catch {
      throw new PageAssetsError(
        'PAGE_ASSETS_RESPONSE_ERROR',
        'page_metadata_definition 不是合法 JSON',
        200,
      );
    }
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new PageAssetsError('PAGE_ASSETS_RESPONSE_ERROR', '页面资产返回的修订缺少页面文档', 200);
  }
  return document as PageDocument;
}

function providerRevisionNumber(value: ProviderPageMetadata): number {
  if (value.revision_number === null || value.revision_number === undefined) {
    return 0;
  }
  if (typeof value.revision_number !== 'number' || !Number.isInteger(value.revision_number)) {
    throw new PageAssetsError(
      'PAGE_ASSETS_RESPONSE_ERROR',
      '页面资产返回的修订缺少 revision_number',
      200,
    );
  }
  return value.revision_number;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new PageAssetsError('PAGE_ASSETS_RESPONSE_ERROR', `页面资产返回缺少 ${field}`, 200);
  }
  return value;
}

function providerError(payload: Record<string, unknown> | null, status: number): PageAssetsError {
  let code: string;
  if (typeof payload?.code === 'string') {
    code = payload.code;
  } else if (typeof payload?.retCode === 'string') {
    code = payload.retCode;
  } else {
    code = 'PAGE_ASSETS_HTTP_ERROR';
  }
  let message: string;
  if (typeof payload?.message === 'string') {
    message = payload.message;
  } else if (typeof payload?.retDesc === 'string' && payload.retDesc) {
    message = payload.retDesc;
  } else {
    message = `页面资产请求失败:HTTP ${status}`;
  }
  const details = payload?.details as { errors?: unknown } | undefined;
  return new PageAssetsError(
    code,
    message,
    status,
    Array.isArray(details?.errors) ? details.errors : [],
  );
}

const REJECTED_HTTP_CODE_MAP: Record<number, string> = {
  400: 'INVALID_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'REVISION_NOT_FOUND',
  409: 'REVISION_CONFLICT',
};

function classifyAssetMutationError(error: unknown): MutationOutcome<never> {
  if (error instanceof PageAssetsError && error.status in REJECTED_HTTP_CODE_MAP) {
    const code =
      error.status === 409 && error.code === 'AMBIGUOUS_RESOURCE'
        ? 'AMBIGUOUS_RESOURCE'
        : REJECTED_HTTP_CODE_MAP[error.status];
    return { status: 'rejected', code, message: error.message };
  }
  if (
    error instanceof DqeGatewayError &&
    ['DQE_CONFIG_ERROR', 'DQE_AUTH_REQUIRED'].includes(error.code)
  ) {
    return {
      status: 'rejected',
      code: error.code === 'DQE_AUTH_REQUIRED' ? 'UNAUTHENTICATED' : 'CONFIG_UNAVAILABLE',
      message: error.message,
    };
  }
  return {
    status: 'unknown',
    message:
      error instanceof Error ? serializePlatformError(error) : '写入结果未确认，请保留工作并核实。',
  };
}

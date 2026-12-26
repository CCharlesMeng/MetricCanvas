export type PlatformJsonValue =
  | string
  | number
  | boolean
  | null
  | PlatformJsonValue[]
  | { [key: string]: PlatformJsonValue };

/** Portable portal contract. No package, framework or build-plugin dependencies. */
export interface PlatformRuntimeConfig {
  dqeEndpoint: string;
  pageMetadataBaseUrl: string;
  authToken?: string;
  operatorId?: string;
  workspaceId?: string;
  cftk?: string;
  env?: string;
  userNo?: string;
  userId?: string;
  userName?: string;
  /** 列候选原始结果扫描上限；默认1000，批次默认200。 */
  columnCandidatesMaxRows?: number;
  /** Fixed query definition consumed by the engine for per-page default dates. */
  finalizationSource?: {
    body: { dsl_list: [{ [key: string]: PlatformJsonValue }] };
    nameField: string;
    dateField: string;
    timeoutMs?: number;
  };
}
export interface PlatformEvent {
  code: 'ready' | 'login-required' | 'session-invalidated';
  message: string;
}

/** Public SDK resource configuration; identity and credentials stay deployment-owned. */
export interface PanguDeployment {
  resourceUrl: string;
  version: string;
}
/** Synchronous, read at dialogue mount. An explicit empty result never falls back to globals. */
export type ReadPanguDeployment = () => PanguDeployment | null | undefined;

/** Portable dialogue contract: SDK implementation remains in the intranet Adapter. */
export interface DialoguePageInput {
  pageId: string | null;
  documentJson: string | null;
  documentSha256: string | null;
  persistedRef: { pageId: string; resourceId: string; revisionId: string } | null;
}
type BodyEvidence =
  | { state: 'complete'; body: PlatformJsonValue }
  | { state: 'redacted' | 'partial'; reason: string; body: PlatformJsonValue }
  | { state: 'unavailable'; reason: string };

export interface RepairEvidence {
  stage: 'config' | 'binding' | 'encode' | 'transport' | 'response' | 'mapping' | 'unknown';
  dispatch: 'not_sent' | 'attempted' | 'responded' | 'unknown';
  itemIndex?: number;
  failure?: {
    rule: string;
    fieldId?: string;
    binding?: string;
    expected?: string;
    observed?: string | readonly string[];
    missingRows?: number;
  };
  prepared?: BodyEvidence;
  request: BodyEvidence | { state: 'not_built' };
  response: (BodyEvidence | { state: 'empty' } | { state: 'not_received' }) & {
    httpStatus?: number;
    sample?: {
      returnedRows?: number;
      checkedRows?: number;
      rowNumbers: readonly number[];
      selection: 'failure_and_control' | 'failure' | 'representative';
      omittedRows?: number;
    };
  };
}

type RepairDetail = { path: string; upstreamCode?: never } | { upstreamCode: string; path?: never };

export interface RepairIssue {
  readonly dataSourceId: string;
  readonly code: string;
  readonly message: string;
  readonly detail?: RepairDetail;
  readonly evidence?: RepairEvidence;
}

export interface DialoguePageRequest {
  /** Only on this user-initiated repair turn. Never persist as session context. */
  readonly dataErrors?: readonly RepairIssue[];
  requestId: string;
  sessionId: string;
  intent: 'create' | 'adjust' | 'publish' | 'confirm-save';
  question: string;
  input: DialoguePageInput;
}
export interface DialogueAgentPort {
  readonly supportsDataRepair?: true;
  readonly repairEvidence?: 'redacted' | 'authorized-body';
  /** Upper bound for the UTF-8 DialoguePageRequest. Required for complete bodies. */
  readonly maxChatRequestBytes?: number;
  /** Synchronous local deployment policy. No network calls or retention. */
  readonly allowRepairBody?: (input: {
    sessionId: string;
    pageId: string;
    dataSourceId: string;
    request: PlatformJsonValue;
    response: PlatformJsonValue;
  }) => boolean;
  /** Missing ID creates a real session; supplied ID restores that exact session. */
  openSession: (
    input: { sessionId?: string },
    signal: AbortSignal,
  ) => Promise<{ sessionId: string }>;
  /** Resolves after the turn and existing component updates have finished, not on enqueue. */
  send: (
    request: DialoguePageRequest,
    signal: AbortSignal,
  ) => Promise<{
    requestId: string;
    status: 'completed' | 'failed' | 'unknown';
    message?: string;
    repairPreviewJson?: string;
  }>;
}
export interface DialogueMountContext {
  sessionId?: string;
  /** SDK input must use this entry before sending, including user-typed questions. */
  submit?: (question: string) => Promise<void>;
  /** Returns the persisted page metadata ID (`resourceId`) of the currently open page, if any. */
  getPageMetadataId?: () => string | undefined;
}
export interface PlatformDialogueAdapter {
  agent?: DialogueAgentPort;
  mount: (element: HTMLElement, context?: DialogueMountContext) => Promise<() => void>;
  /** Updates the mount context in place without tearing down and remounting the SDK container. */
  updateContext?: (context?: DialogueMountContext) => void;
}
export interface PageInfoTarget {
  pageId: string;
  resourceId: string;
}
export interface PageInfoRecord extends PageInfoTarget {
  revisionId: string;
  title: string;
  description: string;
  accessPath?: string;
  titleIsBound?: boolean;
  /** Optional confirmed provider document; never copied from conversational text. */
  documentJson?: string;
}
export interface PageInfoChanges {
  title?: string;
  description?: string;
  accessPath?: string;
  replaceBoundTitle?: boolean;
}
export interface PageInfoPort {
  read: (target: PageInfoTarget, signal?: AbortSignal) => Promise<PageInfoRecord>;
  update: (
    target: PageInfoTarget & { revisionId: string },
    changes: PageInfoChanges,
  ) => Promise<PageInfoRecord>;
}
export interface DataContextFieldCandidate {
  queryField: string;
  label?: string;
  type?: 'string' | 'number' | 'money' | 'date' | 'datetime';
  role?: 'dimension' | 'measure';
  currency?: 'CNY' | 'USD';
  defaultFormat?: string;
}
export interface DataContextSnapshot {
  metrics?: readonly DataContextFieldCandidate[];
  dimensions?: readonly DataContextFieldCandidate[];
  objectFieldsByType?: Readonly<Record<string, readonly DataContextFieldCandidate[]>>;
}
/** Optional read-only catalog port for auto-discovering available metrics/dimensions/object fields. */
export interface DataContextPort {
  read: (
    input?: { kind?: 'metric' | 'object'; objectType?: string },
    signal?: AbortSignal,
  ) => Promise<DataContextSnapshot> | DataContextSnapshot;
}
export type PlatformRoutingMode = 'browser' | 'memory';

/** Public read-only inspection subset. Portal consumers need no engine dependency. */
export type PlatformDataIssue = Omit<RepairIssue, 'evidence'>;
export interface PlatformDataInspector {
  read: () =>
    | {
        pageId: string;
        revisionId?: string;
        fieldLabels: Record<string, Record<string, string>>;
        components: readonly {
          id: string;
          title: string;
          section?: string;
          slots: Record<string, string>;
          fields: readonly string[];
          upstream: readonly string[];
        }[];
        sources: readonly {
          id: string;
          status: string;
          origin: string;
          rows?: number;
          totalCount?: number;
          error?: PlatformDataIssue;
          warnings: readonly string[];
          dependencies: readonly string[];
          blockedBy?: readonly string[];
        }[];
        history: readonly {
          sourceIds: readonly string[];
          purpose: string;
          startedAt: number;
          disposition?: string;
          errorCode?: string;
        }[];
        dropped: number;
      }
    | undefined;
  currentIssues: () => readonly PlatformDataIssue[] | undefined;
  issueToken?: (sourceId: string) => object | undefined;
  subscribe: (listener: () => void) => () => void;
}

/**
 * Host-supplied rendering bindings aligned with `@metriccanvas/embed` `RuntimeInput`
 * (excluding per-page `document`, `execution`, `initialSearch`, `navigation`).
 * Portable across standalone, qiankun microfrontend, and remote workbench SDK entries.
 */
export interface PlatformRuntimeBindings {
  /** Host-owned DataGateway (e.g. OM gateway with appId/orgId headers, region tree, key-office list, finalization, metric definitions). */
  dataGateway?: unknown;
  /** Host-owned DisplayInputs (`{ getSnapshot, subscribe }`). */
  displayInputs?: unknown;
  /** Host-supplied named display dictionaries for `{ type: "dictionary", id }` formats. */
  displayDictionaries?: Readonly<
    Record<
      string,
      Readonly<Record<string, string>> | ((value: string | number) => string | undefined)
    >
  >;
  /** Host-owned RegionMapAdapter (`{ geography?, resolveViewport?, displayNames? }`). */
  regionMap?: unknown;
  /** Register the active reader for this surface only. Return a disposer to release it. */
  onDataInspector?: (reader: PlatformDataInspector) => () => void;
  /** Explicit host grants. Embedded surfaces require literal true for data inspection. */
  permissions?: {
    canInspectData?: boolean;
    canExport?: boolean;
    funcAuthority?: readonly unknown[];
  };
  /** Host-owned single-sheet table export handler. */
  exportHandler?: unknown;
  /** Host-owned AI summary config (`{ generate, ... }`). */
  aiSummary?: unknown;
  /** Opt in to host login recovery on DQE HTTP 401/403/419. */
  onAuthRequired?: (event: { type: 'auth-required'; status: number }) => void;
  /** Instance locale (`zh-CN` / `en-US`, etc.), hot-updatable. */
  locale?: string;
  /** Optional read-only filter editing override. */
  filterEditing?: { readOnly: boolean; reason?: string };
}

export interface PlatformPortalProps<TrustedAuthoring = never> {
  routeBase: string;
  readConfig: () => Partial<PlatformRuntimeConfig> | null | undefined;
  /** Required for in-place identity changes; omit only with configChanges: 'reload'. */
  subscribeConfig?: (changed: () => void) => () => void;
  /** Explicit deployment guarantee: identity/target changes reload the document. */
  configChanges?: 'subscribe' | 'reload';
  onEvent?: (event: PlatformEvent) => void;
  /** Optional portal login callback invoked when backend returns 401 or an authentication failure code. */
  requestLogin?: () => void;
  registerLeaveGuard?: (guard: () => boolean | Promise<boolean>) => () => void;
  dialogueAdapter?: PlatformDialogueAdapter;
  /** Default instance SDK only; an explicit dialogueAdapter takes precedence. */
  readPanguDeployment?: ReadPanguDeployment;
  pageInfo?: PageInfoPort;
  /** Optional trusted program adapter; use the repository's AuthoringIntegration type. */
  authoring?: TrustedAuthoring;
  /** Optional engine DisplayInputs; validated at platform composition, no credentials. */
  displayInputs?: unknown;
  /** Optional engine FilterCandidatesGateway, owned by the trusted deployment Adapter. */
  filterCandidates?: unknown;
  /** Optional read-only data context catalog port; local preview falls back to page & local snapshot. */
  dataContext?: DataContextPort;
  /** Optional host rendering bindings matching `@metriccanvas/embed` (dataGateway, regionMap, displayDictionaries, permissions, etc.). */
  runtime?: PlatformRuntimeBindings;
  /** Routing strategy: `'browser'` owns prefix URLs; `'memory'` keeps navigation internal without touching `window.history`. */
  routingMode?: PlatformRoutingMode;
  /** Initial virtual route in `'memory'` routing mode (default `'/create'`). */
  initialPath?: string;
}

/** Remote-loadable embeddable workbench SDK mount options (no nested micro-frontend). */
export interface WorkbenchEmbedOptions<TrustedAuthoring = never>
  extends Omit<PlatformPortalProps<TrustedAuthoring>, 'routeBase'> {
  /** Path prefix used only when `routingMode` is `'browser'`; defaults to `'/'` in `'memory'` mode. */
  routeBase?: string;
  /** Defaults to `'memory'` so the embedded workbench never mutates the host router or `window.history`. */
  routingMode?: PlatformRoutingMode;
  /** Initial virtual route in `'memory'` mode (default `'/create'`). */
  initialPath?: string;
  /** Optional stylesheet URL override; omitted auto-loads sibling CSS relative to the module URL; `false` disables auto-loading. */
  stylesheetUrl?: string | false;
}

export interface WorkbenchEmbedHandle {
  /** Hot-updates host rendering bindings (e.g. OM appId/orgId gateway, permissions, locale) without unmounting the workbench. */
  updateRuntime: (next: PlatformRuntimeBindings) => void;
  /** Navigates inside the mounted workbench (e.g. `'/create?page=foo&resource=bar'` or `'/manage'`). */
  navigate: (target: string, options?: { replaceState?: boolean }) => Promise<boolean>;
  /** Evaluates unsaved-work leave guards; integrate with host router guards such as Angular `CanDeactivate`. */
  canLeave: () => boolean | Promise<boolean>;
  /** Delivers an apply-page or preview-document notification directly to this mounted workbench instance. */
  applyPage: (detail: { pageId: string } | { previewJson: unknown }) => void;
  /** Delivers an exact saved-draft notification directly to this mounted workbench instance. */
  notifySavedDraft: (draftId: string) => void;
  /** Idempotent teardown releasing DOM, listeners, timers and active sessions. */
  destroy: () => Promise<void>;
}

/** Versioned deployment seam. Implementations live outside the platform repository. */
export interface PlatformDeploymentConnection<TrustedAuthoring = never> {
  props: PlatformPortalProps<TrustedAuthoring>;
  /** Releases only resources owned by this connection, after platform teardown. */
  disconnect?: () => void | Promise<void>;
}
export interface PlatformDeploymentAdapter<TrustedAuthoring = never> {
  contractVersion: '1';
  /** Synchronous local wiring; do not wait for network or shared SDK readiness. */
  connect: (
    input: Readonly<Record<string, unknown>>,
  ) => PlatformDeploymentConnection<TrustedAuthoring>;
}

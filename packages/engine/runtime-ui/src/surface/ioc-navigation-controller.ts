import type { Page } from '@metriccanvas/page';
import {
  type Component,
  type DimensionFilterDeclaration,
  type FilterDeclaration,
  fieldName,
  IOC_REGION_FILTER_ID,
  IOC_REGION_LEVELS,
  type IocOrganizationLevel,
  isIocOrganizationLevel,
  isIocRegionFilterId,
  type NavigationTarget,
  type Row,
  type TextLink,
  usesIocRegion,
  ownEntry,
} from '@metriccanvas/page/internal';
import type {
  DimensionValuesSnapshots,
  DisplaySnapshot,
  FilterValue,
  FilterValues,
} from '../../../runtime/src';
import { cascadeContext, dimensionValueOf } from '../filters/cascade';
import type { ResolvedIocHeader } from '../ioc-header/model';
import {
  isOfficeNavigationFeedback,
  type OfficeNavigationInput,
  officeNavigationInput,
  officeNavigationTarget,
  sameNavigationAddress,
} from '../ioc-header/office-navigation';
import { pageFiltersReadOnly } from '../ioc-header/page-header';
import {
  createIocRegionDefault,
  type pendingIocRegionURL,
  resolveIocRegionURL,
} from '../ioc-region-default';
import {
  isHierarchyDeclaration,
  resolveHierarchyBackTarget,
  resolveIocRegionBackTarget,
  resolveMapBasemap,
  resolveMapClick,
} from '../region-map/map-hierarchy';
import {
  hasRegionMapRouting,
  type RegionMapAdapter,
  regionMapCandidate,
  regionMapSelection,
} from '../region-map';
import { changedFilters } from '../filters/filter-changes';
import type { RuntimeNavigationTarget, RuntimeViewEvent } from '../types';
import type {
  IocNavigationSnapshot,
  PageState,
  PresentationResult,
  RuntimeFilterState,
  SessionInput,
  SurfaceRegionMapSelection,
} from './types';
import type { NavigationTargetResolution } from './url-param-sync';

export interface HandleRegionCandidatesInput {
  next: DimensionValuesSnapshots;
  state: RuntimeFilterState;
  filterValues: FilterValues;
  declarations: readonly FilterDeclaration[];
  candidateContext: {
    displayInputs?: DisplaySnapshot;
    filterRevision: number;
    now: Date;
    page?: Page;
  };
  reloadAllCandidates: () => void;
}

export interface CreateRegionSessionInput {
  loaded: Page;
  search: string;
  initialFilters: FilterValues;
  restored: boolean;
  pendingRegion: ReturnType<typeof pendingIocRegionURL>;
  pendingPreparationIds: ReadonlySet<string>;
}

interface ResolvePendingRegionInput {
  input: NonNullable<ReturnType<typeof pendingIocRegionURL>>;
  next: DimensionValuesSnapshots;
  state: RuntimeFilterState;
  filterValues: FilterValues;
  declarations: readonly FilterDeclaration[];
  candidateContext: HandleRegionCandidatesInput['candidateContext'];
}

export interface IocRegionSession {
  readonly waiting: () => boolean;
  reconcileInitialization: (
    previous: FilterValues,
    values: FilterValues,
    state: RuntimeFilterState,
    changed?: ReadonlySet<string>,
  ) => void;
  handleCandidates: (input: HandleRegionCandidatesInput) => void;
}

export interface IocNavigationDeps {
  getPageState: () => PageState;
  getInitializing: () => boolean;
  getDeclarations: () => readonly FilterDeclaration[];
  getFilterValues: () => FilterValues;
  getFilterEditingReadOnly: () => boolean | undefined;
  getRegionMap: () => RegionMapAdapter | undefined;
  getPresentation: () => PresentationResult | null;
  getEmit: () => ((event: RuntimeViewEvent) => void) | undefined;
  sourceFilterCandidates: (
    declaration: DimensionFilterDeclaration,
  ) => Parameters<typeof regionMapCandidate>[0];
  writeDimension: (
    declaration: DimensionFilterDeclaration,
    values: string[],
    level?: string,
  ) => void;
  targetResult: (
    target: NavigationTarget,
    row?: Row,
    filters?: FilterValues,
    verifiedRegion?: boolean,
  ) => NavigationTargetResolution;
  navigate: (
    href: string,
    event?: MouseEvent,
    entry?: Pick<RuntimeNavigationTarget, 'replace' | 'sourcePageId'>,
    office?: OfficeNavigationInput,
  ) => void;
  textLink: (link: TextLink) => {
    label: string;
    href?: string;
    onclick: (event: MouseEvent) => void;
  };
  setNavigationMessage: (message: string) => void;
  getCurrentLocation?: () => { href: string; baseURI: string };
  onChange: (snapshot: IocNavigationSnapshot) => void;
}

function defaultCurrentLocation(): { href: string; baseURI: string } {
  return { href: window.location.href, baseURI: window.document.baseURI };
}

export class IocNavigationController {
  private state: IocNavigationSnapshot = { regionURLIssue: '' };
  private pendingOffice?: OfficeNavigationInput;

  selectHeaderDimension = (
    declaration: DimensionFilterDeclaration,
    values: string[],
    level?: string,
  ): void => {
    const pageState = this.deps.getPageState();
    if (pageState.phase === 'ready' && isIocRegionFilterId(declaration.id)) {
      const region: FilterValue = {
        type: 'dimension',
        dimension: declaration.dimension,
        values,
        level,
      };
      const target = officeNavigationTarget(pageState.page, region);
      if (target) {
        this.navigateOffice(
          target,
          new Map([...this.deps.getFilterValues(), [IOC_REGION_FILTER_ID, region]]),
        );
        return;
      }
    }
    this.deps.writeDimension(declaration, values, level);
  };

  currentRegionMapSelection = (): SurfaceRegionMapSelection => {
    const pageState = this.deps.getPageState();
    if (pageState.phase !== 'ready' || !usesIocRegion(pageState.page)) {
      return undefined;
    }
    const selected = regionMapSelection(this.deps.getFilterValues().get(IOC_REGION_FILTER_ID));
    if (!selected) {
      return undefined;
    }
    const declaration = this.deps.getDeclarations().find((item): boolean => isIocRegionFilterId(item.id));
    if (!isHierarchyDeclaration(declaration)) {
      return undefined;
    }
    if (
      regionMapCandidate(
        this.deps.sourceFilterCandidates(declaration),
        selected.level,
        selected.value,
      )
    ) {
      return selected;
    }
    return undefined;
  };

  mapBackHandler = (component: Component): (() => void) | undefined => {
    if (component.type !== 'mapChart') {
      return undefined;
    }
    const page = this.editableMapPage();
    if (!page || this.deps.getPresentation()?.component(component.id).enabled === false) {
      return undefined;
    }
    const filterId = this.mapBackFilterId(component);
    if (!filterId) {
      return undefined;
    }
    const declaration = this.deps.getDeclarations().find((item): boolean => item.id === filterId);
    if (!isHierarchyDeclaration(declaration)) {
      return undefined;
    }
    const value = this.deps.getFilterValues().get(declaration.id);
    const candidates = this.deps.sourceFilterCandidates(declaration);
    if (isIocRegionFilterId(declaration.id) && usesIocRegion(page)) {
      const regionTarget = resolveIocRegionBackTarget(declaration, value, candidates);
      if (!regionTarget) {
        return undefined;
      }
      return (): void => {
        if (!this.editableMapPage()) {
          return;
        }
        this.selectHeaderDimension(declaration, regionTarget.values, regionTarget.level);
      };
    }
    const target = resolveHierarchyBackTarget(declaration, value, candidates);
    if (!target) {
      return undefined;
    }
    return (): void => {
      if (!this.editableMapPage()) {
        return;
      }
      this.deps.writeDimension(declaration, target.values, target.level);
    };
  };

  mapOverride = (component: Component): 'china' | 'world' | undefined => {
    if (component.type !== 'mapChart' || !component.props.hierarchyFilter) {
      return undefined;
    }
    const declaration = this.deps
      .getDeclarations()
      .find((item): boolean => item.id === component.props.hierarchyFilter);
    if (!isHierarchyDeclaration(declaration)) {
      return undefined;
    }
    return resolveMapBasemap(
      component.props,
      declaration,
      this.deps.getFilterValues().get(declaration.id),
    );
  };

  constructor(private readonly deps: IocNavigationDeps) {}

  get snapshot(): IocNavigationSnapshot {
    return this.state;
  }

  private publish(patch: Partial<IocNavigationSnapshot>): void {
    this.state = { ...this.state, ...patch };
    this.deps.onChange(this.state);
  }

  setRegionURLIssue(issue: string): void {
    if (this.state.regionURLIssue === issue) {
      return;
    }
    this.publish({ regionURLIssue: issue });
  }

  setPendingOffice(office?: OfficeNavigationInput): void {
    this.pendingOffice = office;
  }

  clearPendingOffice(): void {
    this.pendingOffice = undefined;
  }

  shouldIgnoreSessionFeedback(appliedInput?: SessionInput, next?: SessionInput): boolean {
    if (!appliedInput || !next || !this.pendingOffice) {
      return false;
    }
    return (
      next.dataGateway === appliedInput.dataGateway &&
      next.execution === appliedInput.execution &&
      next.pageRevisionId === appliedInput.pageRevisionId &&
      isOfficeNavigationFeedback(
        appliedInput.document,
        next.document,
        next.initialSearch,
        this.pendingOffice,
      )
    );
  }

  createRegionSession(sessionInput: CreateRegionSessionInput): IocRegionSession {
    const {
      loaded,
      search,
      initialFilters,
      restored,
      pendingRegion,
      pendingPreparationIds,
    } = sessionInput;
    const regionDefault = createIocRegionDefault(loaded, search, initialFilters, restored);
    let redirectingRegion = false;
    let primed = false;

    const resolvePending = (params: ResolvePendingRegionInput): void => {
      const { input, next, state, filterValues, declarations, candidateContext } = params;
      if (!state.preparation().has(IOC_REGION_FILTER_ID) || redirectingRegion) {
        return;
      }
      const context = cascadeContext(
        input.declaration,
        declarations,
        filterValues,
        candidateContext,
      );
      const resolved = resolveIocRegionURL(input, next, context);
      this.setRegionURLIssue(resolved && 'issue' in resolved ? resolved.issue : '');
      if (!resolved || 'issue' in resolved) {
        return;
      }
      const target = officeNavigationTarget(loaded, resolved.value);
      if (target) {
        if ([...pendingPreparationIds].some((id): boolean => state.preparation().has(id))) {
          return;
        }
        redirectingRegion = true;
        this.navigateOffice(
          target,
          new Map([...filterValues, [IOC_REGION_FILTER_ID, resolved.value]]),
          { replace: true, sourcePageId: loaded.id },
          true,
        );
        return;
      }
      state.completePreparation(new Map([[IOC_REGION_FILTER_ID, resolved.value]]));
    };

    return {
      waiting: (): boolean => regionDefault.waiting(),
      reconcileInitialization: (previous, values, state, changed): void => {
        const diff = changed ?? changedFilters(previous, values, state);
        regionDefault.cancel(primed, diff.has(IOC_REGION_FILTER_ID));
        if (!state.preparation().has(IOC_REGION_FILTER_ID)) {
          this.setRegionURLIssue('');
        }
        primed = true;
      },
      handleCandidates: (params): void => {
        const { next, state, filterValues, declarations, candidateContext, reloadAllCandidates } =
          params;
        if (pendingRegion) {
          resolvePending({
            input: pendingRegion,
            next,
            state,
            filterValues,
            declarations,
            candidateContext,
          });
          return;
        }
        const region = declarations.find((declaration): boolean => isIocRegionFilterId(declaration.id));
        if (region?.type !== 'dimension') {
          return;
        }
        const waiting = regionDefault.waiting();
        const context = cascadeContext(region, declarations, filterValues, candidateContext);
        const value = regionDefault.take(next, context);
        if (value) {
          state.commit({
            type: 'initialize',
            values: new Map([...filterValues, [IOC_REGION_FILTER_ID, value]]),
          });
          return;
        }
        if (waiting && !regionDefault.waiting()) {
          reloadAllCandidates();
        }
      },
    };
  }

  navigateOffice(
    target: NavigationTarget,
    filters: FilterValues,
    entry?: Pick<RuntimeNavigationTarget, 'replace' | 'sourcePageId'>,
    verifiedRegion = false,
  ): void {
    const result = this.deps.targetResult(target, {}, filters, verifiedRegion);
    if (!result.ok) {
      this.deps.setNavigationMessage(result.message);
      this.deps.getEmit()?.({
        type: 'navigation-error',
        href: target.href,
        code: result.code,
        message: result.message,
      });
      return;
    }
    const loc = (this.deps.getCurrentLocation ?? defaultCurrentLocation)();
    if (sameNavigationAddress(result.href, loc.href, loc.baseURI)) {
      const message = '代表处下钻地址必须指向另一个页面';
      this.deps.setNavigationMessage(message);
      this.deps.getEmit()?.({
        type: 'navigation-error',
        href: target.href,
        code: 'NAVIGATION_INPUT_INVALID',
        message,
      });
      return;
    }
    this.deps.setNavigationMessage('');
    const office = entry ? undefined : dimensionValueOf(filters, IOC_REGION_FILTER_ID).values[0];
    this.deps.navigate(
      result.href,
      undefined,
      entry,
      office ? officeNavigationInput(target, office) : undefined,
    );
  }

  regionMapActive(): boolean {
    const pageState = this.deps.getPageState();
    return (
      pageState.phase === 'ready' &&
      (hasRegionMapRouting(this.deps.getRegionMap()) || !!pageState.page.mapOverrides) &&
      usesIocRegion(pageState.page)
    );
  }

  private isMapEditingDisabled(pageState: PageState): boolean {
    if (this.deps.getInitializing() || pageState.phase !== 'ready') {
      return true;
    }
    return Boolean(this.deps.getFilterEditingReadOnly()) || pageFiltersReadOnly(pageState.page);
  }

  selectRegionFromMap(
    declaration: DimensionFilterDeclaration,
    level: IocOrganizationLevel,
    value: unknown,
    parent?: { value: unknown },
  ): void {
    const pageState = this.deps.getPageState();
    if (this.isMapEditingDisabled(pageState)) {
      return;
    }
    const node = regionMapCandidate(
      this.deps.sourceFilterCandidates(declaration),
      level,
      value,
      parent,
    );
    if (node) {
      this.selectHeaderDimension(declaration, [node.value], level);
    }
  }

  private isIocRegionMapOfficeDrill(
    declaration: DimensionFilterDeclaration,
    props: Extract<Component, { type: 'mapChart' }>['props'],
    value?: FilterValue,
  ): boolean {
    if (!isIocRegionFilterId(declaration.id) || !this.regionMapActive()) {
      return false;
    }
    if (!props.parentField || !props.codeField) {
      return false;
    }
    return value?.type === 'dimension' && isIocOrganizationLevel(value.level);
  }

  handleMapHierarchyClick(component: Extract<Component, { type: 'mapChart' }>, row: Row): boolean {
    const props = component.props;
    if (!props.hierarchyFilter) {
      return false;
    }
    const declaration = this.deps
      .getDeclarations()
      .find((item): boolean => item.id === props.hierarchyFilter);
    if (!isHierarchyDeclaration(declaration)) {
      return false;
    }
    const value = this.deps.getFilterValues().get(declaration.id);
    if (this.isIocRegionMapOfficeDrill(declaration, props, value) && props.codeField && props.parentField) {
      this.selectRegionFromMap(
        declaration,
        IOC_REGION_LEVELS.office,
        ownEntry(row, fieldName(props.codeField)),
        {
          value: ownEntry(row, fieldName(props.parentField)),
        },
      );
      return true;
    }
    const decision = resolveMapClick(props, declaration, value, row);
    if (decision.kind === 'drill') {
      this.deps.writeDimension(declaration, decision.value.values, decision.value.level);
    }
    return decision.kind !== 'navigate';
  }

  private editableMapPage(): Page | undefined {
    const pageState = this.deps.getPageState();
    if (this.isMapEditingDisabled(pageState) || pageState.phase !== 'ready') {
      return undefined;
    }
    if (!pageState.capabilities.filters) {
      return undefined;
    }
    return pageState.page;
  }

  private mapBackFilterId(component: Extract<Component, { type: 'mapChart' }>): string | undefined {
    if (component.props.hierarchyFilter) {
      return component.props.hierarchyFilter;
    }
    if (
      this.regionMapActive() &&
      component.props.actions?.some(
        (action): boolean => 'writeFilter' in action && isIocRegionFilterId(action.writeFilter),
      )
    ) {
      return IOC_REGION_FILTER_ID;
    }
    return undefined;
  }

  headerTitleLink(
    model: ResolvedIocHeader,
  ): (ReturnType<IocNavigationDeps['textLink']> & { disabled: boolean }) | undefined {
    const target = model.titleNavigate;
    const presentation = this.deps.getPresentation();
    if (!target || presentation?.gate(target).eligible === false) {
      return undefined;
    }
    return {
      ...this.deps.textLink({ ...target, label: model.title ?? '' }),
      disabled: presentation?.gate(target).enabled === false,
    };
  }
}

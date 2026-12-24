import { escapePointer } from '../json-pointer';
import { aiSummaryErrors } from '../components/ai-summary';
import { walkComponents } from '../components/component-walk';
import { isInlineDataSource, isQueryDataSource } from '../query/data-source';
import type { TypedError } from '../errors';
import { conditionalExclusionDefaultErrors } from '../filters/exclusion-filters';
import type { FilterDeclaration } from '../filters/filter';
import { filterExtensionErrors, filterScopeErrors } from '../filters/filter-dependencies';
import { filterOverrideErrors } from '../filters/filter-overrides';
import { iocHeaderErrors } from '../ioc/ioc-header';
import type { Page } from '../page';
import { periodComparisonErrors } from './period-comparison-validation';
import { rowFilterErrors } from './row-filter-validation';
import { reportDateFilterErrors } from '../filters/report-date-filters';
import { rowExpansionErrors } from '../table/validate-expansion';
import type { TemporalEvaluation } from '../period/temporal-evaluation';
import { crossSourceComputeErrors } from './validate-compute-dependencies';
import { pagedJoinErrors } from './validate-paged-join';
import { pagedUnionErrors } from './validate-paged-union';
import { queryResultBindingErrors } from './validate-query-results';
import { componentErrors } from './components/registry';
import { mappingErrors } from './query-selection-validation';
import { computeErrors } from './compute';
import { inlineRowErrors, queryContractErrors } from './data-sources';
import {
  filterDeclarationErrors,
  filterDependsOnErrors,
  hiddenHierarchyPickerErrors,
} from './filters';
import { schemaError } from './helpers';
import {
  detailViewErrors,
  queryPaginationErrors,
  sectionColumnTrackErrors,
  sectionLayerErrors,
  sectionNavigationErrors,
} from './sections';

export function invariantErrors(page: Page, evaluation?: TemporalEvaluation): TypedError[] {
  const errors: TypedError[] = [];
  const filters = page.filters ?? [];
  const { filterIds, filtersById } = collectFilterIndex(filters, errors, evaluation);

  errors.push(
    ...filterDependsOnErrors(filters),
    ...filterExtensionErrors(filters),
    ...filterScopeErrors(page),
    ...filterOverrideErrors(page),
    ...conditionalExclusionDefaultErrors(page),
    ...iocHeaderErrors(page),
    ...aiSummaryErrors(page),
    ...reportDateFilterErrors(page),
    ...crossSourceComputeErrors(page),
    ...periodComparisonErrors(page),
    ...queryResultBindingErrors(page),
    ...pagedJoinErrors(page),
    ...pagedUnionErrors(page),
    ...rowFilterErrors(page),
  );

  const sectionIds = new Set<string>();
  const componentIds = new Set<string>();
  checkPageSections(page, filterIds, sectionIds, componentIds, errors);

  errors.push(...detailViewErrors(page, filterIds, filtersById, componentIds));
  errors.push(...sectionNavigationErrors(page, sectionIds));
  errors.push(...hiddenHierarchyPickerErrors(page));
  errors.push(...queryPaginationErrors(page));
  errors.push(
    ...rowExpansionErrors(page, (nested): TypedError[] => [
      ...dataSourceErrors(nested),
      ...invariantErrors(nested, evaluation),
    ]),
  );
  return errors;
}

function collectFilterIndex(
  filters: FilterDeclaration[],
  errors: TypedError[],
  evaluation?: TemporalEvaluation,
): { filterIds: Set<string>; filtersById: Map<string, FilterDeclaration> } {
  const filterIds = new Set<string>();
  const filtersById = new Map<string, FilterDeclaration>();
  filters.forEach((filter, index): void => {
    if (filterIds.has(filter.id)) {
      errors.push(schemaError(`/filters/${index}/id`, `筛选器 id 重复:${filter.id}`));
    }
    filterIds.add(filter.id);
    filtersById.set(filter.id, filter);
    errors.push(...filterDeclarationErrors(filter, index, `/filters/${index}`, evaluation));
  });
  return { filterIds, filtersById };
}

/** Source contracts depend on their own query leaves, never on the page selection product. */
export function dataSourceErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  const filtersById = new Map((page.filters ?? []).map((filter): [string, FilterDeclaration] => [filter.id, filter]));
  for (const [sourceId, dataSource] of Object.entries(page.dataSources)) {
    const path = `/dataSources/${escapePointer(sourceId)}`;
    errors.push(...computeErrors(dataSource, path));
    if (isInlineDataSource(dataSource)) {
      errors.push(...inlineRowErrors(dataSource, path));
      continue;
    }
    if (isQueryDataSource(dataSource)) {
      errors.push(...mappingErrors(dataSource, `${path}/source/query`));
      errors.push(...queryContractErrors(dataSource, path, filtersById));
    }
  }
  return errors;
}

function checkPageSections(
  page: Page,
  filterIds: ReadonlySet<string>,
  sectionIds: Set<string>,
  componentIds: Set<string>,
  errors: TypedError[],
): void {
  page.sections.forEach((section, sectionIndex): void => {
    if (sectionIds.has(section.id)) {
      errors.push(schemaError(`/sections/${sectionIndex}/id`, `section id 重复:${section.id}`));
    }
    sectionIds.add(section.id);
    errors.push(...sectionLayerErrors(section, sectionIndex));
    errors.push(...sectionColumnTrackErrors(section, sectionIndex));

    walkComponents(
      section.components,
      `/sections/${sectionIndex}/components`,
      (component, path): void => {
        if (componentIds.has(component.id)) {
          errors.push(schemaError(`${path}/id`, `component id 重复:${component.id}`));
        }
        componentIds.add(component.id);
        errors.push(...componentErrors(page, component, path, filterIds));
      },
    );
  });
}

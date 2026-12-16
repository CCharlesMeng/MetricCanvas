import { escapePointer } from '../../json-pointer';
import { chartConstantErrors } from '../chart-value-validation';
import type { TypedError } from '../../errors';
import type { Component, Page } from '../../page';
import type { ComponentValidationContext } from '../bindings';
import { schemaError } from '../helpers';
import {
  validateCategoryBreakdown,
  validateFieldText,
  validateKeyValuePanel,
  validateMetricCard,
  validateRankingCard,
  validateRankingDetailCard,
} from './cards';
import {
  validateBarChart,
  validateGauge,
  validateLineChart,
  validateMapChart,
  validatePieChart,
} from './charts';
import { validateAiSummary, validateTabContainer } from './containers';
import { validateTable } from './table';

export type ComponentValidator<T extends Component['type']> = (
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: T }>,
) => void;

export const componentValidatorRegistry: {
  [T in Component['type']]?: ComponentValidator<T>;
} = {
  aiSummary: validateAiSummary,
  metricCard: validateMetricCard,
  barChart: validateBarChart,
  lineChart: validateLineChart,
  pieChart: validatePieChart,
  table: validateTable,
  keyValuePanel: validateKeyValuePanel,
  categoryBreakdown: validateCategoryBreakdown,
  fieldText: validateFieldText,
  mapChart: validateMapChart,
  gauge: validateGauge,
  tabContainer: validateTabContainer,
  rankingCard: validateRankingCard,
  rankingDetailCard: validateRankingDetailCard,
};

export function componentErrors(
  page: Page,
  component: Component,
  componentPath: string,
  filterIds: ReadonlySet<string>,
): TypedError[] {
  const errors: TypedError[] = chartConstantErrors(component, componentPath);
  for (const [slot, sourceId] of Object.entries(component.data ?? {})) {
    if (!Object.hasOwn(page.dataSources, sourceId)) {
      errors.push(
        schemaError(
          `${componentPath}/data/${escapePointer(slot)}`,
          `数据槽 ${slot} 引用了未知数据源:${sourceId}`,
        ),
      );
    }
  }
  const validator = componentValidatorRegistry[component.type] as
    | ComponentValidator<Component['type']>
    | undefined;
  if (validator) {
    validator(
      {
        page,
        component,
        componentPath,
        filterIds,
        errors,
      },
      component,
    );
  }
  return errors;
}

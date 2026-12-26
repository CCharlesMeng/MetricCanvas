import type {
  Component,
  MetricCardChange,
  MetricCardProps,
  MetricCardRow,
  Page,
  TableColumn,
} from '../page-types';
import type { TypedError } from '../errors';
import { semanticSchemaError } from '../semantic-schema-error';
import { flattenPageComponents, walkPageComponents } from './component-walk';
import { fieldBindingLeaves, fieldName, fieldSlot } from '../fields/field';
import { tableColumnLeaves } from '../table/columns';

export function metricDefinitionErrors(page: Page): TypedError[] {
  return [...metricCodePlacementErrors(page), ...metricCardRowDefinitionErrors(page)];
}

function metricCodePlacementErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  for (const [sourceId, source] of Object.entries(page.dataSources)) {
    for (const [fieldId, field] of Object.entries(source.fields)) {
      const path = `/dataSources/${sourceId}/fields/${fieldId}`;
      if (field.role === 'dimension' && field.metricCode !== undefined) {
        errors.push({
          type: 'SCHEMA_ERROR',
          path: `${path}/metricCode`,
          message: 'metricCode 只允许声明在顶层度量结果字段',
        });
      }
      if (field.type !== 'recordList') {
        continue;
      }
      for (const [itemId, item] of Object.entries(field.items.fields)) {
        if (item.metricCode === undefined) {
          continue;
        }
        errors.push({
          type: 'SCHEMA_ERROR',
          path: `${path}/items/fields/${itemId}/metricCode`,
          message: '嵌套明细字段不能声明 metricCode',
        });
      }
    }
  }
  return errors;
}

function schemaError(path: string, message: string): TypedError {
  return { type: 'SCHEMA_ERROR', path, message };
}

function metricCardDefinitionIssue(definition: unknown, tipCode: unknown): string | undefined {
  if (definition === undefined) {
    return undefined;
  }
  if (isBlankTextLiteral(definition)) {
    return '静态指标说明不能为空白';
  }
  if (tipCode !== undefined) {
    return '同一指标卡的 tipCode 与 definition 互斥';
  }
  return undefined;
}

function metricCardRowDefinitionErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  walkPageComponents(page, (component, path): void => {
    if (component.type !== 'metricCard') {
      return;
    }
    const cardDefinitionIssue = metricCardDefinitionIssue(
      component.props.definition,
      component.props.tipCode,
    );
    if (cardDefinitionIssue) {
      errors.push(schemaError(`${path}/props/definition`, cardDefinitionIssue));
    }
    for (const key of ['rows', 'secondaryRows'] as const) {
      component.props[key]?.forEach((row, index): void => {
        const rowPath = `${path}/props/${key}/${index}`;
        const staticIssue =
          row.definition !== undefined ? metricRowStaticDefinitionIssue(component, row) : undefined;
        if (staticIssue) {
          errors.push(schemaError(`${rowPath}/definition`, staticIssue));
        }
        const dynIssue =
          row.showDefinition === true
            ? metricRowDefinitionIssue(page, component, row, `${rowPath}/showDefinition`)
            : undefined;
        if (dynIssue) {
          errors.push(dynIssue);
        }
      });
    }
  });
  return errors;
}

function isBlankTextLiteral(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length === 0;
}

function metricRowStaticDefinitionIssue(
  component: Extract<Component, { type: 'metricCard' }>,
  row: MetricCardRow,
): string | undefined {
  if (isBlankTextLiteral(row.definition)) {
    return '静态指标说明不能为空白';
  }
  if (row.showDefinition === true) {
    return '同一指标行的 definition 与 showDefinition: true 互斥';
  }
  if (component.props.tipCode !== undefined || component.props.definition !== undefined) {
    return '同一指标卡的卡片级气泡与行级 definition 互斥';
  }
  return undefined;
}

function metricRowDefinitionIssue(
  page: Page,
  component: Extract<Component, { type: 'metricCard' }>,
  row: MetricCardRow,
  path: string,
): TypedError | undefined {
  if (component.props.tipCode !== undefined) {
    return semanticSchemaError(
      path,
      '同一指标卡的 tipCode 与 showDefinition: true 互斥',
      'METRIC_CARD_TIP_CONFLICT',
    );
  }
  if (component.props.definition !== undefined) {
    return semanticSchemaError(path, '同一指标卡的 definition 与 showDefinition: true 互斥');
  }
  for (const binding of fieldBindingLeaves(row.valueField)) {
    const sourceId = component.data[fieldSlot(binding) as keyof typeof component.data];
    const field = sourceId ? page.dataSources[sourceId]?.fields?.[fieldName(binding)] : undefined;
    if (field?.role !== 'measure' || !field.metricCode) {
      return semanticSchemaError(
        path,
        'showDefinition: true 要求 valueField 的每个结果字段声明 metricCode',
      );
    }
  }
  return undefined;
}

/** A document can declare a text reference that only resolves at render time. */
export function metricCardTipAnchor(
  props: Pick<MetricCardProps, 'title' | 'rows' | 'secondaryRows'>,
): 'title' | 'row' | undefined {
  if (hasTipLabel(props.title)) {
    return 'title';
  }
  if (
    props.rows.length === 1 &&
    !props.secondaryRows?.length &&
    hasTipLabel(props.rows[0]?.label)
  ) {
    return 'row';
  }
  return undefined;
}

function hasTipLabel(value: unknown): boolean {
  return value != null && (typeof value !== 'string' || value.trim().length > 0);
}

export function metricCardTipTitleErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  walkPageComponents(page, (component, path): void => {
    if (
      component.type !== 'metricCard' ||
      (component.props.tipCode === undefined && component.props.definition === undefined)
    ) {
      return;
    }
    if (!metricCardTipAnchor(component.props)) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${path}/props/title`,
        message: '指标定义气泡需要非空主标题，或仅有一个带标签的主指标行',
      });
    }
  });
  return errors;
}

/** 主次指标形态的基数约束；既有指标卡分支保持原有行数语义。 */
export function metricCardShapeErrors(props: MetricCardProps, path: string): TypedError[] {
  if (props.variant !== 'primaryDetail' || props.rows.length === 1) {
    return [];
  }
  return [
    {
      type: 'SCHEMA_ERROR',
      path: `${path}/props/rows`,
      message: 'primaryDetail 指标卡必须且只能声明一个主指标；次级指标放入 secondaryRows',
    },
  ];
}

export function hasMetricRowAction(component: Component): boolean {
  if (component.type !== 'metricCard') {
    return false;
  }
  const { rows, secondaryRows = [] } = component.props;
  return [...rows, ...secondaryRows].some(
    (row): boolean =>
      row.action !== undefined ||
      (row.changes?.some((change): boolean => change.action !== undefined) ?? false),
  );
}

function findFilterTableColumn(columns: TableColumn[], field: string): TableColumn | undefined {
  return columns.find((column): boolean =>
    fieldBindingLeaves(column.field).some(
      (leaf): boolean => fieldSlot(leaf) === 'main' && fieldName(leaf) === field,
    ),
  );
}

function filterTableActionErrors(
  page: Page,
  targetSpec: { componentId: string; field: string; values: Array<string | number> },
  targetPath: string,
): TypedError[] {
  const target = flattenPageComponents(page).find(
    (component): boolean => component.id === targetSpec.componentId,
  );
  if (target?.type !== 'table') {
    return [
      {
        type: 'SCHEMA_ERROR',
        path: `${targetPath}/componentId`,
        message: 'filterTable 必须引用当前页的表格组件',
      },
    ];
  }
  const column = findFilterTableColumn(tableColumnLeaves(target.props.columns), targetSpec.field);
  if (!column || column.filterable?.mode !== 'select') {
    return [
      {
        type: 'SCHEMA_ERROR',
        path: `${targetPath}/field`,
        message: 'filterTable 必须引用目标表格已开启 select 表头筛选的列',
      },
    ];
  }
  if (!column.enumValues) {
    return [];
  }
  const allowed = new Set(column.enumValues.map((item): string | number => item.value));
  const invalid = targetSpec.values.some((value): boolean => !allowed.has(value));
  return invalid
    ? [
        {
          type: 'SCHEMA_ERROR',
          path: `${targetPath}/values`,
          message: 'filterTable 的取值必须属于目标列声明的 enumValues',
        },
      ]
    : [];
}

function metricRowActionErrors(
  page: Page,
  action: NonNullable<MetricCardRow['action']>,
  actionPath: string,
): TypedError[] {
  const errors: TypedError[] = [];
  if ('selectTab' in action && action.selectTab) {
    const { componentId, tabId } = action.selectTab;
    const targetPath = `${actionPath}/selectTab`;
    const target = page.sections
      .flatMap((section): Component[] => section.components)
      .find((component): boolean => component.id === componentId);
    if (target?.type !== 'tabContainer') {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${targetPath}/componentId`,
        message: 'selectTab 必须引用当前页的 Tab 容器',
      });
    }
    if (
      target?.type === 'tabContainer' &&
      !target.props.tabs.some((tab): boolean => tab.id === tabId)
    ) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${targetPath}/tabId`,
        message: 'selectTab 引用的页签不属于目标 Tab 容器',
      });
    }
  }
  if ('filterTable' in action && action.filterTable) {
    errors.push(...filterTableActionErrors(page, action.filterTable, `${actionPath}/filterTable`));
  }
  if (action.scrollTo !== undefined) {
    const hasComponent = flattenPageComponents(page).some(
      (component): boolean => component.id === action.scrollTo,
    );
    const hasSection = page.sections.some((section): boolean => section.id === action.scrollTo);
    if (!hasComponent && !hasSection) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${actionPath}/scrollTo`,
        message: 'scrollTo 必须引用当前页已声明的组件 ID 或分区 ID',
      });
    }
  }
  return errors;
}

export function metricCardSelectTabErrors(
  page: Page,
  row: MetricCardRow,
  path: string,
): TypedError[] {
  if (!row.action) {
    return [];
  }
  const errors: TypedError[] = [];
  if (row.link === true) {
    errors.push({
      type: 'SCHEMA_ERROR',
      path: `${path}/link`,
      message: '指标行的 action 与 link: true 不能同时声明',
    });
  }
  errors.push(...metricRowActionErrors(page, row.action, `${path}/action`));
  return errors;
}

export function metricCardChangeActionErrors(
  page: Page,
  change: MetricCardChange,
  path: string,
): TypedError[] {
  if (!change.action) {
    return [];
  }
  return metricRowActionErrors(page, change.action, `${path}/action`);
}

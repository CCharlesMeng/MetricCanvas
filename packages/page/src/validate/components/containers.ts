import { escapePointer } from '../../json-pointer';
import { hasAiSummaryBody } from '../../components/ai-summary';
import { resolveDataSourceFields } from '../../query/data-source';
import type { Component } from '../../page';
import type { ComponentValidationContext } from '../bindings';
import { schemaError } from '../helpers';

function checkAiSummaryRelatedEntry(
  ctx: ComponentValidationContext,
  relatedId: string,
  related: NonNullable<Extract<Component, { type: 'aiSummary' }>['props']['relatedData']>[string],
  terms: Map<string, string>,
): void {
  const relatedPath = `${ctx.componentPath}/props/relatedData/${escapePointer(relatedId)}`;
  const source = ctx.page.dataSources[related.source];
  if (!source) {
    ctx.errors.push(
      schemaError(`${relatedPath}/source`, `关联数据引用了未知数据源:${related.source}`),
    );
    return;
  }
  const fields = resolveDataSourceFields(source);
  const seen = new Set<string>();
  related.fields.forEach((binding, fieldIndex): void => {
    const fieldPath = `${relatedPath}/fields/${fieldIndex}`;
    const declared = Object.hasOwn(fields, binding.field);
    if (!declared) {
      ctx.errors.push(
        schemaError(
          `${fieldPath}/field`,
          `关联字段 ${binding.field} 不在数据源 ${related.source} 中`,
        ),
      );
    }
    if (declared && fields[binding.field]?.role === 'detail') {
      ctx.errors.push(
        schemaError(`${fieldPath}/field`, `AI 总结暂不支持嵌套明细字段:${binding.field}`),
      );
    }
    if (seen.has(binding.field)) {
      ctx.errors.push(schemaError(`${fieldPath}/field`, `关联字段重复:${binding.field}`));
    }
    seen.add(binding.field);
    const termKey = `${related.source}/${binding.field}`;
    const previous = terms.get(termKey);
    if (previous !== undefined && previous !== binding.term) {
      ctx.errors.push(
        schemaError(
          `${fieldPath}/term`,
          `关联字段 ${binding.field} 的术语映射冲突:${previous}/${binding.term}`,
        ),
      );
    } else {
      terms.set(termKey, binding.term);
    }
  });
}

export function validateAiSummary(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'aiSummary' }>,
): void {
  if (hasAiSummaryBody(component.props)) {
    return;
  }
  const terms = new Map<string, string>();
  for (const [relatedId, related] of Object.entries(component.props.relatedData ?? {})) {
    checkAiSummaryRelatedEntry(ctx, relatedId, related, terms);
  }
}

export function validateTabContainer(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'tabContainer' }>,
): void {
  const tabIds = new Set<string>();
  component.props.tabs.forEach((tab, tabIndex): void => {
    if (tabIds.has(tab.id)) {
      ctx.errors.push(
        schemaError(`${ctx.componentPath}/props/tabs/${tabIndex}/id`, `Tab id 重复:${tab.id}`),
      );
    }
    tabIds.add(tab.id);
  });
  if (component.props.defaultTab !== undefined && !tabIds.has(component.props.defaultTab)) {
    ctx.errors.push(
      schemaError(
        `${ctx.componentPath}/props/defaultTab`,
        `defaultTab 不是已声明的 Tab:${component.props.defaultTab}`,
      ),
    );
  }
}
